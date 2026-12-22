// Backend / traffic-pool endpoint settings for the standalone build.
//
// The decoupled client POSTs `{ action, args }` to `<base>/actions`. By
// default that is `./actions` (works inside a Muse space); standalone Web /
// Windows / Android builds can also sign in to muse.ai right here — the
// session is auto-detected and routed straight to the configured Muse space's
// own runtime endpoint so AI generation works without any custom backend.
// The panel auto-recognises the space's canvases on open and does not ask
// the user to type or display a space slug. A custom action gateway / traffic-pool base URL + Bearer token
// still takes priority when filled in.
// All values live in localStorage only.
import { useCallback, useEffect, useState } from "react";
import {
  getStoredApiBase,
  getStoredApiToken,
  hasConfiguredApiKey,
  isLocalStandaloneMode,
  resolveActionEndpoint,
  setStoredApiBase,
  setStoredApiToken,
} from "./standalone/backend";
import {
  hasNativeMuseBridge,
  isInsideMuseSpace,
  logoutMuse,
  openMuseLogin,
} from "./standalone/museClient";
import { useMuseAuth } from "./useMuseAuth";
import { MuseCredentialImport } from "./MuseCredentialImport";
import { api } from "./api";

export function BackendSettings({ onClose }: { onClose: () => void }) {
  const [base, setBase] = useState(() => getStoredApiBase());
  const [token, setToken] = useState(() => getStoredApiToken());
  const [saved, setSaved] = useState(false);
  const [recognized, setRecognized] = useState<
    { title: string; nodeCount: number; groupCount: number }[]
  >([]);
  const [recognizedTotals, setRecognizedTotals] = useState("");
  const [recognizing, setRecognizing] = useState(false);
  const [recognizeNote, setRecognizeNote] = useState("");
  const { muse, refreshing, refresh } = useMuseAuth();
  const endpoint = resolveActionEndpoint(base.trim());
  const localMode = isLocalStandaloneMode();
  const nativeBridge = hasNativeMuseBridge();

  // 自动识别本空间画布：打开面板即读取真实画布列表（画布数/节点/编组
  // 总数 + 最近 6 张标题），不用填写或显示空间地址/slug。内部路由不变，
  // 这里只做展示，不改道。
  const recognize = useCallback(async () => {
    setRecognizing(true);
    setRecognizeNote("");
    try {
      const res = await api.listCanvases({});
      setRecognized(
        res.canvases.slice(0, 6).map((c) => ({
          title: c.title,
          nodeCount: c.nodeCount,
          groupCount: c.groupCount,
        })),
      );
      const nodes = res.canvases.reduce((sum, c) => sum + c.nodeCount, 0);
      const groups = res.canvases.reduce((sum, c) => sum + c.groupCount, 0);
      setRecognizedTotals(
        `${res.canvases.length} 张画布 · ${nodes} 个节点 · ${groups} 个编组`,
      );
    } catch (e) {
      setRecognized([]);
      setRecognizedTotals("");
      setRecognizeNote(
        `还没识别到画布：${e instanceof Error ? e.message : String(e)}。登录 Muse.ai 后点「重新识别」。`,
      );
    } finally {
      setRecognizing(false);
    }
  }, []);

  useEffect(() => {
    if (muse.loggedIn || isInsideMuseSpace() || base.trim()) void recognize();
    // 只在打开面板时自动识别一次；登录态变化后可点「重新识别」。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const dataSource = base.trim()
    ? "自定义后端"
    : muse.loggedIn && muse.spaceAccess
      ? "Muse 空间（本空间）"
      : muse.loggedIn
        ? "Muse 直连（无需空间）"
        : "本机离线";

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/70 sm:items-center sm:p-4"
      role="dialog"
      aria-label="后端 / Muse.ai 连接设置"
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
            <h2 className="text-lg font-bold">连接与后端</h2>
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              当前数据源：
              <span className="font-semibold text-cyan-200">{dataSource}</span>
              {" · "}
              画布操作会 POST 到
              <code className="mx-1 text-[#c4b5fd]">
                {base.trim()
                  ? endpoint
                  : muse.loggedIn && muse.spaceAccess
                    ? "本空间通道（自动识别）"
                    : muse.loggedIn
                      ? "Muse 直连通道（Noise WS → 你的 Muse VM）"
                      : "./actions"}
              </code>
            </p>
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
          {/* ---- Muse.ai account (自动识别 + 直连生成) ---- */}
          <section
            className="rounded-[22px] border border-cyan-300/20 bg-cyan-400/[0.06] p-4"
            aria-label="Muse.ai 登录"
          >
            <div className="flex items-center gap-3">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  muse.loggedIn && muse.spaceAccess
                    ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]"
                    : muse.loggedIn
                      ? "bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.8)]"
                      : "bg-white/25"
                }`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">
                  {muse.loggedIn && muse.spaceAccess
                    ? "已连接 Muse.ai"
                    : muse.loggedIn
                      ? "已登录 Muse.ai · 直连模式（无需空间）"
                      : "登录 Muse.ai，直接调用 Muse 生成"}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
                  {muse.loggedIn && muse.spaceAccess
                    ? `已自动识别登录态${muse.profile.name ? `（${muse.profile.name}）` : ""}，生成 / Agent / 画布全部走本空间通道，已自动识别，无需再填任何地址。`
                    : muse.loggedIn
                      ? `已登录 Muse.ai${muse.profile.name ? `（${muse.profile.name}）` : ""} · 直连模式已就绪：不需要空间，AI 对话 / 生成直接走你账号自己的 Muse VM（占用你自己账号的额度），本机画布保存在本机。可在下方「测试直连通道」逐步验证。`
                      : "在 App 内登录 Muse.ai 后会自动识别登录成功，生成、Agent 跟网页版一样直接跑在 Muse 上。"}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {muse.loggedIn ? (
                <>
                  <button
                    type="button"
                    aria-label="重新检测 Muse.ai 登录态"
                    disabled={refreshing}
                    onClick={refresh}
                    className="min-h-10 rounded-full bg-cyan-300 px-4 py-2 text-sm font-bold text-black disabled:opacity-60"
                  >
                    {refreshing ? "检测中…" : "重新检测"}
                  </button>
                  <button
                    type="button"
                    aria-label="退出 Muse.ai 登录"
                    onClick={() => {
                      logoutMuse();
                      refresh();
                    }}
                    className="min-h-10 rounded-full border border-white/15 px-4 py-2 text-sm text-[#d8d8de]"
                  >
                    退出登录
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  aria-label="登录 Muse.ai"
                  disabled={refreshing}
                  onClick={() => {
                    openMuseLogin();
                    window.setTimeout(refresh, 1500);
                  }}
                  className="min-h-10 rounded-full bg-cyan-300 px-5 py-2 text-sm font-bold text-black disabled:opacity-60"
                >
                  登录 Muse.ai
                </button>
              )}
              {!nativeBridge && !isInsideMuseSpace() && !muse.loggedIn && (
                <span className="text-[11px] leading-relaxed text-[var(--dim)]">
                  网页版浏览器无法在站外读取 muse.ai 登录态：安卓 / Windows App 里可一键登录自动识别。
                </span>
              )}
              {muse.note && muse.loggedIn && muse.spaceAccess && (
                <span className="text-[11px] text-[var(--dim)]">{muse.note}</span>
              )}
            </div>
            <MuseCredentialImport className="mt-2.5" />
          </section>

          {localMode && (
            <p className="mt-3 rounded-xl bg-amber-300/10 px-3 py-2 text-xs leading-relaxed text-amber-200 ring-1 ring-amber-300/20">
              当前是离线本地模式：新建和编辑的画布保存在本机（新建、打开、重命名、删除、导入导出都可用）；登录 Muse.ai 或填写下面的后端地址并保存后，下一次请求立即切到远程，AI 生成 / Agent 也能用了。
              {hasConfiguredApiKey() ? " 本机已保存 API Key，可在画布内用自有 Key 生成。" : ""}
            </p>
          )}

          {/* ---- 自动识别本空间画布（不用填地址） ---- */}
          <section
            className="mt-4 rounded-[22px] border border-violet-300/20 bg-violet-400/[0.06] p-4"
            aria-label="自动识别本空间画布"
          >
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold">本空间画布（自动识别）</p>
              <button
                type="button"
                aria-label="重新识别本空间画布"
                disabled={recognizing}
                onClick={() => void recognize()}
                className="ml-auto min-h-9 shrink-0 rounded-full bg-white/10 px-4 py-1.5 text-[13px] font-semibold disabled:opacity-60"
              >
                {recognizing ? "识别中…" : "重新识别"}
              </button>
            </div>
            {recognizedTotals ? (
              <>
                <p className="mt-1 text-xs font-semibold text-cyan-200">
                  {recognizedTotals}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {recognized.map((c, i) => (
                    <li
                      key={`${c.title}-${i}`}
                      className="flex items-center justify-between gap-2 rounded-xl bg-black/25 px-3 py-1.5 text-xs ring-1 ring-white/10"
                    >
                      <span className="min-w-0 truncate font-semibold">{c.title}</span>
                      <span className="shrink-0 text-[var(--dim)]">
                        {c.nodeCount} 节点{c.groupCount ? ` · ${c.groupCount} 组` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                {recognizeNote ||
                  (recognizing
                    ? "正在自动识别本空间画布…"
                    : "登录 Muse.ai 后会自动识别本空间画布，不用填任何地址。")}
              </p>
            )}
          </section>

          <label className="mt-4 block">
            <span className="mb-1 block text-sm font-semibold">
              后端 / 流量池地址（可选，优先于 Muse.ai）
            </span>
            <input
              aria-label="后端 / 流量池地址输入框"
              value={base}
              onChange={(e) => {
                setBase(e.target.value);
                setSaved(false);
              }}
              placeholder="留空 = 自动（Muse.ai 登录态 / ./actions）；例如 https://pool.example.com"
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
