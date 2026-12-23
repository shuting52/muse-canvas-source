// v0.9.8 — 「Muse 账号池」 management card (compact flat layout).
//
// Reusable light-blue card embedded in the 设置 tab (homePage.tsx) and the
// Muse account modal (MuseCredentialImport.tsx, also used inside
// backendSettings.tsx). Features:
//   • Collapsible header (v0.10.1, collapsed by default): Muse logo + 「Muse 账号池」
//     + 「可用 X / 共 Y」 + 「当前：label」 + rotating chevron; 「全部刷新」 lives
//     inside the expanded body so tapping the header toggles cleanly.
//   • toggle 「额度不足自动切换下一个号」 (default ON)
//   • Compact account rows (flat, no glass):
//       [Muse logo]  label  [状态胶囊]  + 真实名 / email subtitle
//       quota bar + 「Free · 已用 X%（剩 Y%）」+ 重置时间 + 加购包
//       horizontal pill actions: 切换 / 恢复可用 / 刷新额度 / 改名 / 删除
//   • Honest quota UX: failed reads show 「暂未读取到额度」 + reason — never a
//     fake 0%.
//   • footer (expanded body): 「+ 登录新账号」 (fresh session) and 「+ 粘贴 Cookie/Token」
//
// Muse logo asset: `assets/muse-logo.png` copied from the open-source 「叠号」
// project (ldjx7/multi-agent-account-manager, Apache-2.0, public/logos/muse.png).
import { useEffect, useMemo, useState } from "react";
import museLogo from "./assets/muse-logo.png";
import {
  addPoolAccountFromPaste,
  ensureAccountPoolMigrated,
  getPoolSummary,
  openMuseLoginForPool,
  openReloginForPool,
  refreshAccountQuota,
  refreshAllAccountQuotas,
  refreshStaleAccountQuotas,
  removeAccount,
  renameAccount,
  resetAccountToStandby,
  setAutoSwitchOnQuota,
  subscribeAccountPool,
  subscribePoolNotice,
  switchActiveAccount,
  type MuseAccountPool,
  type MusePoolAccount,
} from "./standalone/museAccountPool";
import {
  formatMuseResetLabel,
  hasMuseQuotaData,
  isMuseQuotaExhausted,
} from "./standalone/museQuota";
import { refreshMuseAuth } from "./standalone/museClient";
import { IconChevronDown } from "./icons";

export function useAccountPool(): {
  pool: MuseAccountPool;
  summary: ReturnType<typeof getPoolSummary>;
} {
  const [pool, setPool] = useState<MuseAccountPool>(() => ensureAccountPoolMigrated());
  useEffect(() => {
    const unsub = subscribeAccountPool((next) => setPool(next));
    setPool(ensureAccountPoolMigrated());
    return unsub;
  }, []);
  const summary = useMemo(() => getPoolSummary(pool), [pool]);
  return { pool, summary };
}

type DisplayStatus = "active" | "standby" | "exhausted" | "invalid";

const STATUS_LABEL: Record<DisplayStatus, string> = {
  active: "使用中",
  standby: "待命",
  exhausted: "额度耗尽",
  invalid: "需重登",
};

const STATUS_CLASS: Record<DisplayStatus, string> = {
  active: "border-emerald-300/30 bg-emerald-400/15 text-emerald-200",
  standby: "border-cyan-300/25 bg-cyan-300/10 text-cyan-200",
  exhausted: "border-amber-300/30 bg-amber-300/10 text-amber-200",
  invalid: "border-rose-300/30 bg-rose-400/10 text-rose-200",
};

function deriveDisplayStatus(acc: MusePoolAccount): DisplayStatus {
  if (acc.status === "invalid" || acc.quota?.sessionExpired || isAuthExpiredQuotaError(acc.quota?.error))
    return "invalid";
  if (acc.status === "exhausted" || isMuseQuotaExhausted(acc.quota)) return "exhausted";
  if (acc.status === "active") return "active";
  return "standby";
}

/** v0.13.6: quota error text that means the Muse session itself expired. */
function isAuthExpiredQuotaError(error?: string | null): boolean {
  if (!error) return false;
  return /登录已失效|重新登录|logged\s*out|unauthori[sz]ed|auth\.muse\.ai|session\s*expired|(?:^|[^0-9])401(?:[^0-9]|$)/i.test(
    error,
  );
}

/** v0.13.6: show the in-place 「重新登录」 action for 需重登 / expired-session accounts. */
function needsRelogin(acc: MusePoolAccount): boolean {
  return (
    acc.status === "invalid" ||
    acc.quota?.sessionExpired === true ||
    isAuthExpiredQuotaError(acc.quota?.error)
  );
}

function identitySubtitle(acc: MusePoolAccount): string {
  const name = acc.displayName || acc.profile?.name || "";
  const email = acc.email || acc.profile?.email || "";
  const parts: string[] = [];
  if (name && name !== acc.label) parts.push(name);
  if (email && email !== acc.label && email !== name) parts.push(email);
  return parts.join(" · ");
}

function formatTime(ts?: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function QuotaBlock({ acc, refreshing }: { acc: MusePoolAccount; refreshing: boolean }) {
  const q = acc.quota;
  const hasData = hasMuseQuotaData(q);
  const authExpired = q?.sessionExpired === true || isAuthExpiredQuotaError(q?.error);
  if (!hasData) {
    if (refreshing) {
      return <p className="mt-2 text-[11px] font-medium text-cyan-200">正在读取 Muse 实时额度…</p>;
    }
    return (
      <div className="mt-2 rounded-lg border border-dashed border-white/10 bg-white/[0.02] px-2.5 py-2">
        <p className="text-[11px] text-white/55">暂未读取到额度</p>
        {authExpired ? (
          <p className="mt-0.5 text-[10px] font-semibold leading-relaxed text-rose-200">
            Muse 登录已失效 · 点上方「需重登」或下方「重新登录」更新该账号
          </p>
        ) : (
          q?.error && (
            <p className="mt-0.5 break-words text-[10px] leading-relaxed text-white/45">{q.error}</p>
          )
        )}
        {acc.exhaustedReason && (
          <p className="mt-0.5 break-words text-[10px] leading-relaxed text-white/45">
            {acc.exhaustedReason}
            {acc.exhaustedAt ? ` · ${formatTime(acc.exhaustedAt)}` : ""}
          </p>
        )}
        {!q && (
          <p className="mt-0.5 text-[10px] text-white/35">点下方「刷新额度」读取该账号的实时额度</p>
        )}
      </div>
    );
  }

  const pct = typeof q?.percentUsed === "number" ? q.percentUsed : null;
  const remaining = pct != null ? Math.max(0, 100 - pct) : null;
  const tier = q?.tier || "Muse";
  const statusText = q?.unlimited
    ? "无限额度"
    : pct != null
      ? `已用 ${pct}%（剩 ${remaining}%）`
      : q?.planValue || "额度已读取";
  const barColor = pct == null ? "#7CC4FA" : pct < 70 ? "#7CC4FA" : pct < 90 ? "#FFE58F" : "#FFD9CF";
  const reset = formatMuseResetLabel(q?.resetsAt ?? null);
  const exhausted = isMuseQuotaExhausted(q);
  const topupText = q?.topupLabel
    ? q.topupTitle && q.topupTitle !== "额外的使用额度"
      ? `${q.topupTitle}：${q.topupLabel}`
      : `加购包：${q.topupLabel}`
    : "";
  const metaParts: string[] = [];
  if (reset) metaParts.push(`重置：${reset}`);
  if (q?.tokensLeftLabel) metaParts.push(q.tokensLeftLabel);

  return (
    <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <p className="text-[11px] font-bold text-white">
          {tier} <span className="font-normal text-white/45">·</span> {statusText}
        </p>
        {refreshing && <span className="text-[10px] text-cyan-200">更新中…</span>}
      </div>
      {pct != null && (
        <div
          className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={`已用额度 ${pct}%`}
        >
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${Math.max(pct > 0 ? 3 : 0, Math.min(100, pct))}%`, background: barColor }}
          />
        </div>
      )}
      {metaParts.length > 0 && (
        <p className="mt-1 break-words text-[10px] leading-relaxed text-white/50">
          {metaParts.join(" · ")}
        </p>
      )}
      {topupText && (
        <p className="mt-0.5 break-words text-[10px] leading-relaxed text-white/50">{topupText}</p>
      )}
      {exhausted && (
        <p className="mt-0.5 text-[10px] font-semibold text-amber-200">
          本周期额度已用尽 · 等待重置或加购
        </p>
      )}
      {authExpired && (
        <p className="mt-0.5 text-[10px] font-semibold text-rose-200">
          Muse 登录已失效 · 点上方「需重登」或下方「重新登录」更新该账号
        </p>
      )}
      {q?.error && (
        <p className="mt-0.5 break-words text-[10px] leading-relaxed text-amber-200">
          更新失败：{q.error}（显示上次读取结果）
        </p>
      )}
      {q?.readAt ? (
        <p className="mt-0.5 text-[10px] text-white/30">上次读取：{formatTime(q.readAt)}</p>
      ) : null}
    </div>
  );
}

export function MuseAccountPoolCard({ className = "" }: { className?: string }) {
  const { pool, summary } = useAccountPool();
  // v0.10.1: collapsed by default so the 设置 page stays clean and scannable;
  // background stale-quota refresh still runs while collapsed and updates the
  // summary badge lazily (no blocking fetch on mount).
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<"info" | "ok" | "err">("info");
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(() => new Set());
  const [refreshingAll, setRefreshingAll] = useState(false);

  // v0.13.6: mirror pool notices (e.g. 「已重新登录「账号 2」，正在刷新额度…」→
  // 「已刷新「账号 2」额度」) into the card's status line.
  useEffect(() => {
    return subscribePoolNotice((msg) => {
      if (!msg) return;
      setMessage(msg);
      setMessageTone(/暂未读取到|失败|无法|错误/.test(msg) ? "err" : "ok");
    });
  }, []);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  // v0.9.8: silently refresh stale/missing quota snapshots for all accounts
  // once the card is shown (no-op on plain web without the native bridge).
  // v0.9.9: delayed 1.2s after mount and run fully asynchronously so the card
  // is instantly interactive.
  const accountIdsKey = pool.accounts.map((a) => a.id).join(",");
  useEffect(() => {
    if (!pool.accounts.length) return;
    void refreshStaleAccountQuotas(5 * 60 * 1000, { delayMs: 1200 }).catch(() => undefined);
  }, [accountIdsKey, pool.activeId]);

  const show = (text: string, tone: "info" | "ok" | "err" = "info") => {
    setMessage(text);
    setMessageTone(tone);
  };

  const markRefreshing = (id: string, on: boolean) => {
    setRefreshingIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const doRefresh = async (acc: MusePoolAccount) => {
    if (refreshingIds.has(acc.id)) return;
    markRefreshing(acc.id, true);
    show(`正在刷新「${acc.label}」额度…`, "info");
    try {
      const res = await refreshAccountQuota(acc.id, { allowBrowserFetch: true, manual: true });
      if (res.ok) show(`已刷新「${acc.label}」额度`, "ok");
      else show(`「${acc.label}」暂未读取到额度：${res.error ?? "未知原因"}`, "err");
    } finally {
      markRefreshing(acc.id, false);
    }
  };

  const doRefreshAll = async () => {
    if (refreshingAll) return;
    setRefreshingAll(true);
    show("正在刷新全部账号额度…", "info");
    try {
      const res = await refreshAllAccountQuotas(undefined, { manual: true });
      if (res.ok > 0 && res.failed === 0) {
        show(`已刷新 ${res.ok} 个账号的额度`, "ok");
      } else if (res.ok > 0) {
        show(
          `已刷新 ${res.ok} 个账号，${res.failed} 个暂未读取到${res.errors.length ? `：${res.errors.slice(0, 2).join("；")}` : ""}`,
          "info",
        );
      } else if (res.failed > 0) {
        show(`未能读取到额度${res.errors.length ? `：${res.errors.slice(0, 2).join("；")}` : ""}`, "err");
      } else {
        show("账号池还是空的", "info");
      }
    } finally {
      setRefreshingAll(false);
    }
  };

  const doSwitch = (id: string) => {
    if (switchActiveAccount(id)) {
      show("已切换当前账号", "ok");
      void refreshMuseAuth().catch(() => undefined);
    }
  };

  const doReset = (id: string) => {
    if (resetAccountToStandby(id)) show("已恢复为待命状态", "ok");
  };

  const doDelete = (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    removeAccount(id);
    show("已从账号池删除", "info");
    void refreshMuseAuth().catch(() => undefined);
  };

  const saveRename = (id: string) => {
    if (renameAccount(id, editingLabel)) {
      setEditingId(null);
      setEditingLabel("");
      show("备注已更新", "ok");
    } else {
      show("备注不能为空", "err");
    }
  };

  const doFreshLogin = () => {
    const res = openMuseLoginForPool();
    if (res.ok) {
      show("正在打开登录页…请登录另一个 Muse.ai 账号", "info");
    } else {
      show(res.error ?? "无法打开登录页", "err");
    }
  };

  // v0.13.6: in-place 「重新登录」 for [需重登] accounts — updates THAT account
  // (same label/order) instead of adding a duplicate 账号 3.
  const doRelogin = (acc: MusePoolAccount) => {
    const res = openReloginForPool(acc.id);
    if (res.ok) {
      show(
        `正在打开登录页…请登录「${acc.label}」的 Muse.ai 账号（成功后原位更新，不新增账号）`,
        "info",
      );
    } else {
      show(res.error ?? "无法打开登录页", "err");
    }
  };

  const submitPaste = async () => {
    if (busy) return;
    if (!raw.trim()) {
      show("先粘贴 Cookie、Cookie-Editor JSON 或 Bearer Token", "err");
      return;
    }
    setBusy(true);
    show("正在验证凭证并加入账号池…", "info");
    try {
      const res = await addPoolAccountFromPaste(raw);
      if (res.ok) {
        setRaw("");
        setPasteOpen(false);
        show("已添加新账号并切换过去", "ok");
        void refreshMuseAuth().catch(() => undefined);
      } else {
        show(res.error ?? "添加失败：Muse 服务器未认可这组凭证", "err");
      }
    } finally {
      setBusy(false);
    }
  };

  const messageClass =
    messageTone === "ok"
      ? "border-emerald-300/30 bg-emerald-400/10 text-emerald-200"
      : messageTone === "err"
        ? "border-rose-300/30 bg-rose-400/10 text-rose-200"
        : "border-cyan-300/25 bg-cyan-300/10 text-cyan-200";

  return (
    <section
      className={`glass rounded-[22px] p-4 text-[var(--text)] ${className}`}
      aria-label="Muse 账号池"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label="Muse 账号池（展开或收起）"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center gap-2 text-left"
      >
        <img
          src={museLogo}
          alt="Muse"
          className="h-7 w-7 shrink-0 rounded-[9px] object-cover shadow-[0_2px_6px_rgba(15,76,129,0.18)]"
        />
        <span className="text-sm font-bold text-white">Muse 账号池</span>
        <span
          className="shrink-0 rounded-full border border-cyan-300/25 bg-cyan-300/10 px-2 py-0.5 text-[11px] font-semibold text-cyan-200"
          aria-label={`可用账号 ${summary.available} / 共 ${summary.total}`}
        >
          可用 {summary.available} / 共 {summary.total}
        </span>
        {summary.activeLabel ? (
          <span className="min-w-0 flex-1 truncate text-right text-[11px] text-white/50">
            当前：{summary.activeLabel}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <span
          aria-hidden="true"
          className={`shrink-0 text-white/40 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        >
          <IconChevronDown size={16} />
        </span>
      </button>

      {open && (
        <>
          <div className="mt-3 flex items-center justify-end">
            <button
              type="button"
              aria-label="刷新全部账号额度"
              disabled={refreshingAll || pool.accounts.length === 0}
              onClick={() => void doRefreshAll()}
              className="min-h-8 shrink-0 rounded-full border border-cyan-300/30 bg-cyan-300/10 px-2.5 text-[11px] font-semibold text-cyan-200 disabled:opacity-45"
            >
              {refreshingAll ? "刷新中…" : "全部刷新"}
            </button>
          </div>

          {/* Auto-switch toggle */}
          <div className="mt-2.5 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
            <span className="text-xs font-semibold text-white/80">额度不足自动切换下一个号</span>
            <button
              type="button"
              role="switch"
              aria-checked={pool.autoSwitchOnQuota}
              aria-label="额度不足自动切换下一个号"
              onClick={() => setAutoSwitchOnQuota(!pool.autoSwitchOnQuota)}
              className={`relative h-6 w-11 shrink-0 rounded-full border transition ${
                pool.autoSwitchOnQuota
                  ? "border-cyan-300/50 bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5]"
                  : "border-white/20 bg-white/15"
              }`}
            >
              <span
                className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white shadow transition-all ${
                  pool.autoSwitchOnQuota ? "left-[22px]" : "left-0.5"
                }`}
                style={{ width: 18, height: 18 }}
              />
            </button>
          </div>

          {pool.accounts.length === 0 ? (
        <p className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-4 text-center text-xs leading-relaxed text-white/50">
          账号池还是空的。登录 Muse.ai 后当前账号会自动加入，也可以点下面的「+ 登录新账号」或「+ 粘贴 Cookie/Token」添加。
        </p>
      ) : (
        <ul className="mt-3 space-y-2" aria-label="账号池账号列表">
          {pool.accounts.map((acc) => {
            const editing = editingId === acc.id;
            const displayStatus = deriveDisplayStatus(acc);
            const statusLabel = STATUS_LABEL[displayStatus];
            const subtitle = identitySubtitle(acc);
            const refreshing = refreshingIds.has(acc.id);
            return (
              <li
                key={acc.id}
                className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5"
                aria-label={`账号 ${acc.label}`}
              >
                {/* Top row: Muse logo + label + status pill + real identity subtitle */}
                <div className="flex items-start gap-2.5">
                  <img
                    src={museLogo}
                    alt=""
                    aria-hidden="true"
                    className="mt-0.5 h-7 w-7 shrink-0 rounded-[8px] object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {editing ? (
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <input
                            aria-label="账号备注输入框"
                            value={editingLabel}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            maxLength={60}
                            autoComplete="off"
                            className="min-h-8 min-w-0 flex-1 rounded-lg border border-white/15 bg-black/25 px-2 text-xs text-white outline-none focus:border-cyan-300"
                          />
                          <button
                            type="button"
                            aria-label="保存账号备注"
                            onClick={() => saveRename(acc.id)}
                            className="min-h-8 shrink-0 rounded-full bg-cyan-300 px-2.5 text-[11px] font-bold text-black"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            aria-label="取消编辑账号备注"
                            onClick={() => {
                              setEditingId(null);
                              setEditingLabel("");
                            }}
                            className="min-h-8 shrink-0 rounded-full border border-white/15 px-2.5 text-[11px] text-white/70"
                          >
                            取消
                          </button>
                        </span>
                      ) : (
                        <>
                          <span className="min-w-0 max-w-full truncate text-xs font-bold text-white">
                            {acc.label}
                          </span>
                          {displayStatus === "invalid" ? (
                            <button
                              type="button"
                              title="点此重新登录"
                              aria-label={`账号 ${acc.label} 需重登，点此重新登录`}
                              onClick={() => doRelogin(acc)}
                              className={`muse-relogin-pill shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold underline decoration-dotted underline-offset-2 ${STATUS_CLASS[displayStatus]}`}
                            >
                              {statusLabel}
                            </button>
                          ) : (
                            <span
                              className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${STATUS_CLASS[displayStatus]}`}
                            >
                              {statusLabel}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    {!editing && subtitle && (
                      <p className="mt-0.5 truncate text-[10px] text-white/45" title={subtitle}>
                        {subtitle}
                      </p>
                    )}
                  </div>
                </div>

                {/* Middle row: live quota bar + reset time + top-up */}
                <QuotaBlock acc={acc} refreshing={refreshing} />

                {/* Bottom action row: compact single-row pills (v0.10.0: tighter
                    padding/gap + no ml-auto so all 4 buttons fit on one row on
                    360–390px screens instead of `删除` dropping to row 2). */}
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {needsRelogin(acc) && (
                    <button
                      type="button"
                      aria-label={`重新登录账号 ${acc.label}`}
                      onClick={() => doRelogin(acc)}
                      className="muse-relogin-sticker min-h-8 shrink-0 whitespace-nowrap px-2.5 text-[11px]"
                    >
                      重新登录
                    </button>
                  )}
                  {acc.status === "standby" && (
                    <button
                      type="button"
                      aria-label={`切换到账号 ${acc.label}`}
                      onClick={() => doSwitch(acc.id)}
                      className="min-h-8 shrink-0 whitespace-nowrap rounded-full bg-cyan-300 px-2.5 text-[11px] font-bold text-black"
                    >
                      切换
                    </button>
                  )}
                  {(acc.status === "exhausted" || acc.status === "invalid") && (
                    <button
                      type="button"
                      aria-label={`恢复账号 ${acc.label} 可用`}
                      onClick={() => doReset(acc.id)}
                      className="min-h-8 shrink-0 whitespace-nowrap rounded-full border border-cyan-300/30 bg-cyan-300/10 px-2 text-[11px] font-semibold text-cyan-200"
                    >
                      恢复可用
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`刷新账号 ${acc.label} 额度`}
                    disabled={refreshing}
                    onClick={() => void doRefresh(acc)}
                    className="min-h-8 shrink-0 whitespace-nowrap rounded-full border border-cyan-300/30 bg-cyan-300/10 px-2 text-[11px] font-semibold text-cyan-200 disabled:opacity-50"
                  >
                    {refreshing ? "读取中…" : "刷新额度"}
                  </button>
                  {!editing && (
                    <button
                      type="button"
                      aria-label={`重命名账号 ${acc.label}`}
                      onClick={() => {
                        setEditingId(acc.id);
                        setEditingLabel(acc.label);
                      }}
                      className="min-h-8 shrink-0 whitespace-nowrap rounded-full border border-white/10 px-2 text-[11px] text-white/55"
                    >
                      改名
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`删除账号 ${acc.label}`}
                    onClick={() => doDelete(acc.id)}
                    className={`min-h-8 shrink-0 whitespace-nowrap rounded-full border px-2 text-[11px] font-semibold ${
                      confirmDeleteId === acc.id
                        ? "border-rose-300/50 bg-rose-400/20 text-rose-200"
                        : "border-white/10 text-white/55"
                    }`}
                  >
                    {confirmDeleteId === acc.id ? "确认删除" : "删除"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Footer actions */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label="登录新账号加入账号池"
          onClick={doFreshLogin}
          className="min-h-9 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-3.5 text-xs font-bold text-white shadow-[0_4px_12px_rgba(15,122,245,0.22)]"
        >
          + 登录新账号
        </button>
        <button
          type="button"
          aria-label="粘贴 Cookie 或 Token 添加新号"
          aria-expanded={pasteOpen}
          onClick={() => setPasteOpen((v) => !v)}
          className="min-h-9 rounded-full border border-cyan-300/30 bg-cyan-300/10 px-3.5 text-xs font-semibold text-cyan-200"
        >
          + 粘贴 Cookie/Token
        </button>
      </div>
      <p className="mt-1.5 text-[10px] leading-relaxed text-white/40">
        「+ 登录新账号」会先保存当前账号，再打开全新登录页（自动清空 muse.ai Cookie 以登录另一个号；取消会还原原账号）。凭证只保存在本机，不会上传或写入日志。
      </p>

      {pasteOpen && (
        <div className="mt-2.5 rounded-xl border border-white/10 bg-black/25 p-3">
          <textarea
            aria-label="账号池：粘贴 Cookie 或 Token 输入框"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              if (message) setMessage("");
            }}
            placeholder={`粘贴示例：\n[{"name":"session","value":"...","domain":".muse.ai"}]\n或：Cookie: a=1; b=2\n或：Bearer eyJhbGciOi...`}
            rows={3}
            spellCheck={false}
            autoComplete="off"
            className="w-full resize-y rounded-lg border border-white/15 bg-black/35 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-cyan-300"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="验证凭证并加入账号池"
              disabled={busy}
              onClick={() => void submitPaste()}
              className="min-h-8 rounded-full bg-cyan-300 px-3.5 text-[11px] font-bold text-black disabled:opacity-50"
            >
              {busy ? "验证中…" : "验证并添加"}
            </button>
            <button
              type="button"
              aria-label="清空粘贴内容"
              disabled={busy || !raw}
              onClick={() => {
                setRaw("");
                setMessage("");
              }}
              className="min-h-8 rounded-full px-2 text-[11px] text-white/50 disabled:opacity-30"
            >
              清空
            </button>
          </div>
        </div>
      )}

          {message && (
            <p
              role="status"
              className={`mt-2.5 rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${messageClass}`}
            >
              {message}
            </p>
          )}
        </>
      )}
    </section>
  );
}
