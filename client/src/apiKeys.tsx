// API Key 设置中心（2026-12-20 用户要求：市面上各种 AI 大模型
// 各大厂商的 API）：预设 OpenAI / Claude / Gemini / DeepSeek /
// 通义千问 / 豆包 / 智谱 / Kimi / 即梦·可灵（图像视频）/ 自定义
// OpenAI 兼容。Key 只存本机浏览器 localStorage，服务端不落库；
// 测试连接与生成时随请求转发一次（浏览器直连多被 CORS 拦）。
import { useEffect, useMemo, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();

type ProviderKind = "openai" | "anthropic";
type ProviderPreset = {
  id: string;
  name: string;
  category: string;
  kind: ProviderKind;
  baseUrl: string;
  models: string[];
  note: string;
};

const PRESETS: ProviderPreset[] = [
  { id: "openai", name: "OpenAI", category: "文本/图像", kind: "openai", baseUrl: "https://api.openai.com/v1", models: ["gpt-4o", "gpt-4o-mini", "gpt-image-1"], note: "platform.openai.com 创建 Key" },
  { id: "claude", name: "Claude（Anthropic）", category: "文本", kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", models: ["claude-sonnet-4-5", "claude-haiku-4-5"], note: "console.anthropic.com 创建 Key" },
  { id: "gemini", name: "Gemini（Google）", category: "文本/图像", kind: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", models: ["gemini-2.5-flash", "gemini-2.5-pro"], note: "aistudio.google.com 创建 Key（OpenAI 兼容地址）" },
  { id: "deepseek", name: "DeepSeek", category: "文本", kind: "openai", baseUrl: "https://api.deepseek.com/v1", models: ["deepseek-chat", "deepseek-reasoner"], note: "platform.deepseek.com 创建 Key" },
  { id: "qwen", name: "通义千问（阿里云）", category: "文本/图像/视频", kind: "openai", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", models: ["qwen-plus", "qwen-max", "wanx2.1-t2i-turbo"], note: "阿里云百炼控制台创建 Key" },
  { id: "doubao", name: "豆包（火山方舟）", category: "文本/图像/视频", kind: "openai", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", models: ["doubao-seed-1-6-250615"], note: "火山引擎方舟控制台创建 Key，模型填接入点/模型名" },
  { id: "zhipu", name: "智谱 GLM", category: "文本/图像/视频", kind: "openai", baseUrl: "https://open.bigmodel.cn/api/paas/v4", models: ["glm-4-plus", "glm-4-flash", "cogview-4"], note: "open.bigmodel.cn 创建 Key" },
  { id: "kimi", name: "Kimi（月之暗面）", category: "文本", kind: "openai", baseUrl: "https://api.moonshot.cn/v1", models: ["moonshot-v1-8k", "kimi-k2-0711-preview"], note: "platform.moonshot.cn 创建 Key" },
  { id: "jimeng-kling", name: "即梦 / 可灵（需自备中转地址）", category: "图像/视频", kind: "openai", baseUrl: "", models: [], note: "即梦走火山引擎、可灵走快手开放平台，协议各异：填你的厂商/中转 OpenAI 兼容地址与模型名后可测试与生成" },
  { id: "custom", name: "自定义（OpenAI 兼容）", category: "任意", kind: "openai", baseUrl: "", models: [], note: "任何 OpenAI 兼容接口：填地址、Key、模型名" },
];

type SavedKey = {
  presetId: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
};

const STORAGE_KEY = "muse-canvas-api-keys-v1";

function loadSaved(): Record<string, SavedKey> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedKey>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function maskKey(key: string): string {
  if (key.length <= 8) return "••••••••";
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

export function ApiKeysPanel({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<Record<string, SavedKey>>(loadSaved);
  const [activeId, setActiveId] = useState<string>("openai");
  const [draftKey, setDraftKey] = useState("");
  const [draftBase, setDraftBase] = useState("");
  const [draftModel, setDraftModel] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<"" | "test" | "gen">("");
  const [message, setMessage] = useState("");
  const [genType, setGenType] = useState<"text" | "image">("text");
  const [genPrompt, setGenPrompt] = useState("");
  const [genText, setGenText] = useState("");
  const [genImage, setGenImage] = useState("");
  const [remoteModels, setRemoteModels] = useState<string[]>([]);

  const preset = useMemo(
    () => PRESETS.find((p) => p.id === activeId) ?? PRESETS[0]!,
    [activeId],
  );
  const current = saved[activeId];

  useEffect(() => {
    setDraftKey(current?.apiKey ?? "");
    setDraftBase(current?.baseUrl ?? preset.baseUrl);
    setDraftModel(current?.model ?? preset.models[0] ?? "");
    setMessage("");
    setGenText("");
    setGenImage("");
    setRemoteModels([]);
    setShowKey(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  function persist(next: Record<string, SavedKey>) {
    setSaved(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
  }

  function save(enabled: boolean) {
    if (!draftKey.trim()) {
      setMessage("先把这个厂商的 API Key 粘进来再保存");
      return;
    }
    if (!draftBase.trim()) {
      setMessage("接口地址不能为空（即梦/可灵/自定义需填厂商或中转地址）");
      return;
    }
    persist({
      ...saved,
      [activeId]: {
        presetId: activeId,
        apiKey: draftKey.trim(),
        baseUrl: draftBase.trim(),
        model: draftModel.trim(),
        enabled,
      },
    });
    setMessage(`已保存到本机浏览器（${maskKey(draftKey.trim())}），服务端不存你的 Key`);
  }

  function remove() {
    const next = { ...saved };
    delete next[activeId];
    persist(next);
    setDraftKey("");
    setMessage("已删除本机保存的这个 Key");
  }

  async function test() {
    if (!draftKey.trim() || !draftBase.trim()) {
      setMessage("先填 Key 和接口地址再测试");
      return;
    }
    setBusy("test");
    setMessage("正在连接厂商接口…");
    try {
      const r = await api.testApiKey({
        baseUrl: draftBase.trim(),
        apiKey: draftKey.trim(),
        kind: preset.kind,
      });
      setMessage(r.message + (r.models.length ? `，可用模型 ${r.models.length} 个` : ""));
      setRemoteModels(r.models);
      if (r.ok && r.models.length && !draftModel.trim()) setDraftModel(r.models[0]!);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "测试失败，检查地址与 Key");
    } finally {
      setBusy("");
    }
  }

  async function generate() {
    if (!draftKey.trim() || !draftBase.trim() || !draftModel.trim()) {
      setMessage("先填 Key、接口地址和模型名再生成");
      return;
    }
    if (!genPrompt.trim()) {
      setMessage("写一句要生成的内容");
      return;
    }
    setBusy("gen");
    setMessage("正在用你的自有 API 生成…");
    setGenText("");
    setGenImage("");
    try {
      const r = await api.generateWithApiKey({
        baseUrl: draftBase.trim(),
        apiKey: draftKey.trim(),
        kind: preset.kind,
        model: draftModel.trim(),
        type: genType,
        prompt: genPrompt.trim(),
      });
      setMessage(r.message);
      setGenText(r.text);
      setGenImage(r.imageUrl);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "生成失败");
    } finally {
      setBusy("");
    }
  }

  const modelOptions = Array.from(new Set([...preset.models, ...remoteModels]));

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-label="API Key 设置中心"
    >
      <button type="button" aria-label="关闭 API Key 设置背景" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div className="glass-strong sheet-up relative flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-t-[28px] text-[var(--text)] sm:rounded-[28px]">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold">API Key 设置中心</h2>
            <p className="text-xs text-[var(--dim)]">
              各大厂商大模型 Key 自己填：只存本机浏览器，服务端不落库；测试/生成时转发一次。没填也能用画布自带生成；启用后在本面板用自有 API 生成，画布批量生成仍走自带通道不会偷扣厂商余额。
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭 API Key 设置中心"
            onClick={onClose}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-lg"
          >
            ×
          </button>
        </div>

        <div className="agent-scroll flex-1 overflow-y-auto px-5 py-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="选择厂商">
            {PRESETS.map((p) => {
              const s = saved[p.id];
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-label={`厂商：${p.name}${s ? "（已保存）" : ""}`}
                  aria-pressed={activeId === p.id}
                  onClick={() => setActiveId(p.id)}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm font-medium ${
                    activeId === p.id
                      ? "bg-cyan-300 font-bold text-black"
                      : "bg-white/10 text-[var(--text)]"
                  }`}
                >
                  {p.name}
                  {s ? <span className="ml-1 text-xs">{s.enabled ? "● 已启用" : "● 已保存"}</span> : null}
                </button>
              );
            })}
          </div>

          <div className="mt-5 space-y-4">
            <p className="text-sm text-[var(--dim)]">
              {preset.name} · {preset.category} — {preset.note}
            </p>

            <label className="block">
              <span className="mb-1 block text-sm font-semibold">{preset.name} API Key</span>
              <span className="flex gap-2">
                <input
                  {...FIELDS.testApiKey.apiKey}
                  aria-label={`${preset.name} API Key 输入框`}
                  type={showKey ? "text" : "password"}
                  value={draftKey}
                  onChange={(e) => setDraftKey(e.target.value)}
                  placeholder="粘贴你的 API Key（只存本机）"
                  autoComplete="off"
                  className="min-h-11 min-w-0 flex-1 rounded-2xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm outline-none focus:border-cyan-300"
                />
                <button
                  type="button"
                  aria-label={showKey ? "隐藏 Key" : "显示 Key"}
                  onClick={() => setShowKey((v) => !v)}
                  className="min-h-11 shrink-0 rounded-full bg-white/10 px-4 text-sm"
                >
                  {showKey ? "隐藏" : "显示"}
                </button>
              </span>
              {current ? (
                <span className="mt-1 block text-xs text-[var(--dim)]">
                  本机已保存：{maskKey(current.apiKey)} · 模型 {current.model || "未选"} · {current.enabled ? "已启用" : "未启用"}
                </span>
              ) : null}
            </label>

            <label className="block">
              <span className="mb-1 block text-sm font-semibold">接口地址 Base URL</span>
              <input
                {...FIELDS.testApiKey.baseUrl}
                aria-label="接口地址 Base URL 输入框"
                value={draftBase}
                onChange={(e) => setDraftBase(e.target.value)}
                placeholder="https://…/v1"
                autoComplete="off"
                className="min-h-11 w-full rounded-2xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm outline-none focus:border-cyan-300"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-sm font-semibold">模型（可手改，测试连接后可从厂商列表选）</span>
              <input
                {...FIELDS.generateWithApiKey.model}
                aria-label="模型名输入框"
                value={draftModel}
                onChange={(e) => setDraftModel(e.target.value)}
                placeholder="模型名，如 gpt-4o / deepseek-chat"
                list="api-key-model-options"
                autoComplete="off"
                className="min-h-11 w-full rounded-2xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm outline-none focus:border-cyan-300"
              />
              <datalist id="api-key-model-options">
                {modelOptions.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-label="保存并启用这个 Key"
                onClick={() => save(true)}
                className="min-h-11 rounded-full bg-cyan-300 px-5 py-2.5 text-sm font-bold text-black"
              >
                保存并启用
              </button>
              <button
                type="button"
                aria-label="测试连接这个 Key"
                disabled={busy !== ""}
                onClick={() => void test()}
                className="min-h-11 rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                {busy === "test" ? "测试中…" : "测试连接"}
              </button>
              {current ? (
                <button
                  type="button"
                  aria-label="删除本机保存的这个 Key"
                  onClick={remove}
                  className="min-h-11 rounded-full bg-rose-500/20 px-5 py-2.5 text-sm font-semibold text-rose-200"
                >
                  删除 Key
                </button>
              ) : null}
            </div>

            {message ? (
              <p role="status" className="rounded-2xl bg-white/5 px-4 py-3 text-sm leading-relaxed">
                {message}
              </p>
            ) : null}

            <div className="rounded-3xl border border-white/10 bg-black/20 p-4">
              <h3 className="text-sm font-bold">用自有 API 生成（验证真能出结果）</h3>
              <div className="mt-3 flex gap-2" role="group" aria-label="生成类型">
                {(
                  [
                    ["text", "文本"],
                    ["image", "图片"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`生成类型：${label}`}
                    aria-pressed={genType === value}
                    onClick={() => setGenType(value)}
                    className={`min-h-11 rounded-full px-4 py-2 text-sm ${
                      genType === value ? "bg-cyan-300 font-bold text-black" : "bg-white/10"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <textarea
                {...FIELDS.generateWithApiKey.prompt}
                aria-label="自有 API 生成提示词输入框"
                value={genPrompt}
                onChange={(e) => setGenPrompt(e.target.value)}
                placeholder={genType === "image" ? "描述要生成的图片…" : "写要问/要生成的一句话…"}
                rows={3}
                className="mt-3 w-full rounded-2xl border border-white/15 bg-black/30 px-4 py-3 text-sm outline-none focus:border-cyan-300"
              />
              <button
                type="button"
                aria-label="用自有 API 生成"
                disabled={busy !== ""}
                onClick={() => void generate()}
                className="mt-3 min-h-11 rounded-full bg-amber-300 px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50"
              >
                {busy === "gen" ? "生成中…" : "用自有 API 生成"}
              </button>
              {genText ? (
                <p className="mt-3 whitespace-pre-wrap rounded-2xl bg-white/5 px-4 py-3 text-sm leading-relaxed">{genText}</p>
              ) : null}
              {genImage ? (
                <img src={genImage} alt="自有 API 生成的图片" className="mt-3 max-h-80 w-full rounded-2xl object-contain" />
              ) : null}
              <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                视频类厂商（可灵/即梦等）协议各异：填其 OpenAI 兼容/中转地址后可先测试连接；画布内批量生成默认仍走画布自带通道，启用自有 Key 不会偷偷扣你的厂商余额，只有你点上面生成才调用。
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
