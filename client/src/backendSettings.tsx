// Backend / traffic-pool endpoint settings for the standalone build.
//
// The decoupled client POSTs `{ action, args }` to `<base>/actions`. By
// default that is `./actions` (works inside a Muse space); standalone Web /
// Windows / Android builds can point it at their own action gateway or
// traffic-pool backend. Both values live in localStorage only.
import { useEffect, useState } from "react";
import {
  getStoredApiBase,
  getStoredApiToken,
  isLocalStandaloneMode,
  resolveActionEndpoint,
  setStoredApiBase,
  setStoredApiToken,
} from "./standalone/backend";

export function BackendSettings({ onClose }: { onClose: () => void }) {
  const [base, setBase] = useState(() => getStoredApiBase());
  const [token, setToken] = useState(() => getStoredApiToken());
  const [saved, setSaved] = useState(false);
  const endpoint = resolveActionEndpoint(base.trim());
  const localMode = isLocalStandaloneMode();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = () => {
    setStoredApiBase(base);
    setStoredApiToken(token);
    setSaved(true);
  };

  const reset = () => {
    setStoredApiBase("");
    setStoredApiToken("");
    setBase("");
    setToken("");
    setSaved(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-label="后端 / 流量池地址设置"
    >
      <button
        type="button"
        aria-label="关闭后端设置背景"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
      />
      <div className="glass-strong sheet-up relative flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-t-[28px] text-[var(--text)] sm:rounded-[28px]">
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-bold">后端 / 流量池地址</h2>
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              画布操作（列画布、保存、生成、Agent 等）会 POST 到
              <code className="mx-1 text-[#c4b5fd]">{endpoint}</code>
              。留空默认 ./actions（Muse 空间内直接可用）；独立版 / 桌面版 /
              安卓版填你的 action 网关或流量池后端地址。
            </p>
            {localMode && (
              <p className="mt-2 rounded-xl bg-amber-300/10 px-3 py-2 text-xs leading-relaxed text-amber-200 ring-1 ring-amber-300/20">
                当前是离线本地模式：还没填后端地址，新建和编辑的画布会保存在本机（新建、打开、重命名、删除、导入导出都可用）；填好地址保存后，下一次请求立即切回后端，AI 生成 / Agent 也能用了。
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭后端设置"
            onClick={onClose}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-lg"
          >
            ×
          </button>
        </div>

        <div className="agent-scroll flex-1 overflow-y-auto px-5 py-4">
          <label className="block">
            <span className="mb-1 block text-sm font-semibold">
              后端 / 流量池地址
            </span>
            <input
              aria-label="后端 / 流量池地址输入框"
              value={base}
              onChange={(e) => {
                setBase(e.target.value);
                setSaved(false);
              }}
              placeholder="留空 = ./actions；例如 https://pool.example.com"
              autoComplete="off"
              spellCheck={false}
              className="min-h-11 w-full rounded-2xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm outline-none focus:border-cyan-300"
            />
            <span className="mt-1 block text-xs text-[var(--dim)]">
              会自动拼成 <code>{endpoint}</code>
            </span>
          </label>

          <label className="mt-4 block">
            <span className="mb-1 block text-sm font-semibold">
              访问令牌（可选，Bearer Token）
            </span>
            <input
              aria-label="访问令牌输入框"
              type="password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setSaved(false);
              }}
              placeholder="流量池 / 网关要求鉴权时填写"
              autoComplete="off"
              className="min-h-11 w-full rounded-2xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm outline-none focus:border-cyan-300"
            />
            <span className="mt-1 block text-xs text-[var(--dim)]">
              只保存在本机 localStorage，不会写入仓库或服务端。
            </span>
          </label>

          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={save}
              className="min-h-11 rounded-full bg-cyan-300 px-5 py-2.5 text-sm font-bold text-black"
            >
              保存
            </button>
            <button
              type="button"
              onClick={reset}
              className="min-h-11 rounded-full bg-white/10 px-5 py-2.5 text-sm"
            >
              恢复默认 ./actions
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-full bg-white/10 px-5 py-2.5 text-sm"
            >
              关闭
            </button>
          </div>
          {saved ? (
            <p className="mt-3 text-xs text-emerald-300">
              已保存 ✓ 下一次请求立即生效（无需刷新）。
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
