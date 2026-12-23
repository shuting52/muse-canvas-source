// v0.13.7 → v0.13.8 — 「Muse 账号池」 management card (Liquid Glass, clean list layout).
//
// Layout follows the clean multi-account list style: one plump white rounded
// container with hairline dividers; every account is a single scannable row
//   [avatar + status dot + Muse badge] [name/email · quota meta · slim bar]
//   [status pill · reset date · chevron]
// and tapping a row smoothly expands its action tray (accordion). The card
// itself stays collapsed by default (v0.10.1) with 「全部展开 / 全部收起」.
//
// v0.13.7 highlights:
//   • NEW bouncy pill on the most recently added account (until renamed).
//   • One-tap 「禁用」 (prominent when quota is full) + 「启用」; 已禁用 pill with
//     a concise reason line (额度已满 · 恢复后自动唤醒 / 已手动禁用).
//   • Honest, concise quota copy — raw HTTP diagnostics stay hidden inside a
//     small expandable 「详情」 toggle, never a 4-line HTTP wall.
//   • Real account identity (name / email) shown prominently; falls back to
//     「账号 N」 only when Muse has not returned an identity yet.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMuseBackHandler } from "./backNav";
import museLogo from "./assets/muse-logo.png";
import {
  ACCOUNT_EMAIL_PLACEHOLDER,
  accountDisplayLabel,
  addPoolAccountFromPaste,
  clearAllAccounts,
  isGenericAccountLabel,
  disableAccount,
  enableAccount,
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
  subscribeReloginMismatch,
  type ReloginMismatchInfo,
  switchActiveAccount,
  type MuseAccountPool,
  type MusePoolAccount,
} from "./standalone/museAccountPool";
import {
  conciseMuseQuotaError,
  formatMuseResetLabel,
  hasMuseQuotaData,
  isMuseQuotaExhausted,
  museQuotaFailureNotice,
} from "./standalone/museQuota";
import { refreshMuseAuth } from "./standalone/museClient";
import { IconChevronDown } from "./icons";

const POOL_EXPANDED_STORAGE_KEY = "muse-canvas-pool-expanded-v1";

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

type DisplayStatus = "active" | "standby" | "exhausted" | "invalid" | "disabled";

const STATUS_LABEL: Record<DisplayStatus, string> = {
  active: "使用中",
  standby: "待命",
  exhausted: "额度耗尽",
  invalid: "需重登",
  disabled: "已禁用",
};

const STATUS_CLASS: Record<DisplayStatus, string> = {
  active: "muse-pill muse-pill--active",
  standby: "muse-pill muse-pill--standby",
  exhausted: "muse-pill muse-pill--exhausted",
  invalid: "muse-pill muse-pill--invalid",
  disabled: "muse-pill muse-pill--disabled",
};

const DOT_CLASS: Record<DisplayStatus, string> = {
  active: "muse-dot muse-dot--ok",
  standby: "muse-dot muse-dot--ok",
  exhausted: "muse-dot muse-dot--warn",
  invalid: "muse-dot muse-dot--danger",
  disabled: "muse-dot muse-dot--off",
};

function deriveDisplayStatus(acc: MusePoolAccount): DisplayStatus {
  if (acc.disabled === true) return "disabled";
  if (acc.status === "invalid" || acc.quota?.sessionExpired || isAuthExpiredQuotaError(acc.quota?.error, acc.quota?.errorDetail))
    return "invalid";
  if (acc.status === "exhausted" || isMuseQuotaExhausted(acc.quota)) return "exhausted";
  if (acc.status === "active") return "active";
  return "standby";
}

/** v0.13.6/7: quota error text that means the Muse session itself expired. */
function isAuthExpiredQuotaError(error?: string | null, detail?: string | null): boolean {
  const text = `${error ?? ""} ${detail ?? ""}`;
  if (!text.trim()) return false;
  return /登录已失效|重新登录|logged\s*out|unauthori[sz]ed|auth\.(?:muse\.ai|meta\.com)|session\s*expired|(?:^|[^0-9])401(?:[^0-9]|$)/i.test(
    text,
  );
}

/** v0.13.6: show the in-place 「重新登录」 action for 需重登 / expired-session accounts. */
function needsRelogin(acc: MusePoolAccount): boolean {
  return (
    acc.status === "invalid" ||
    acc.quota?.sessionExpired === true ||
    isAuthExpiredQuotaError(acc.quota?.error, acc.quota?.errorDetail)
  );
}

/** v0.14.3: primary title is ALWAYS the real login email (never 账号 1/2/3). */
function primaryName(acc: MusePoolAccount): string {
  return accountDisplayLabel(acc);
}

function secondaryIdentity(acc: MusePoolAccount): string {
  const parts: string[] = [];
  const primary = primaryName(acc);
  const name = (acc.displayName || acc.profile?.name || "").trim();
  if (name && name !== primary && !primary.includes(name)) parts.push(name);
  const uname = (acc.profile?.username || "").trim();
  if (uname && uname !== primary && !parts.includes(uname)) parts.push(uname);
  const label = (acc.label || "").trim();
  if (label && !isGenericAccountLabel(label) && label !== primary && !primary.includes(label) && !parts.includes(label)) {
    parts.push(label);
  }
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

function resetShortLabel(iso?: string | null): string {
  const full = formatMuseResetLabel(iso ?? null);
  if (!full) return "";
  if (full === "即将重置") return full;
  const head = full.split(" ")[0] ?? full;
  return `${head}重置`;
}

function quotaSummaryText(acc: MusePoolAccount, refreshing: boolean): string {
  const q = acc.quota;
  if (refreshing) return "正在读取额度…";
  if (hasMuseQuotaData(q)) {
    const parts: string[] = [];
    const tier = q?.tier || "Muse";
    parts.push(tier);
    if (q?.unlimited) parts.push("无限额度");
    else if (typeof q?.percentUsed === "number") parts.push(`已用 ${q.percentUsed}%`);
    else if (q?.planValue) parts.push(q.planValue);
    if (q?.tokensLeftLabel) parts.push(q.tokensLeftLabel);
    if (q?.topupLabel) parts.push(`额外 ${q.topupLabel}`);
    return parts.join(" · ");
  }
  if (acc.disabled === true) {
    return acc.disabledReason === "quota_full" ? "额度已满 · 恢复后自动唤醒" : "已手动禁用";
  }
  if (needsRelogin(acc)) return "登录已失效，点开重新登录";
  if (acc.exhaustedReason) return "额度不足，点开查看";
  if (q?.error) return conciseMuseQuotaError(q.error, q.errorDetail);
  return "暂未读到额度，点「刷新额度」重试";
}

function quotaBarColor(pct: number | null, exhausted: boolean): string {
  if (exhausted) return "#FF6B8B";
  if (pct == null) return "#1FB37A";
  if (pct >= 90) return "#FF6B8B";
  if (pct >= 70) return "#F5A524";
  return "#1FB37A";
}

function loadExpandedIds(): string[] | null {
  try {
    const raw = localStorage.getItem(POOL_EXPANDED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    return null;
  }
}

function saveExpandedIds(ids: string[]): void {
  try {
    localStorage.setItem(POOL_EXPANDED_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}

function defaultExpandedIds(pool: MuseAccountPool): string[] {
  const out: string[] = [];
  const many = pool.accounts.length > 3;
  for (const a of pool.accounts) {
    const important = a.status === "active" || a.isNew === true || needsRelogin(a);
    if (important && (!many || out.length === 0)) out.push(a.id);
  }
  return out;
}

export function MuseAccountPoolCard({
  className = "",
  variant = "card",
}: {
  className?: string;
  /** v0.14.1: "modal" renders the full pool controls always-open inside its own settings modal sheet. */
  variant?: "card" | "modal";
}) {
  const { pool, summary } = useAccountPool();
  // v0.10.1: collapsed by default so the 设置 page stays clean and scannable;
  // background stale-quota refresh still runs while collapsed.
  // v0.14.1: inside the independent 「Muse 账号池」 modal the body is always open.
  const isModal = variant === "modal";
  const [openState, setOpenState] = useState(false);
  const open = isModal || openState;
  const [expandedIds, setExpandedIds] = useState<string[]>(() => loadExpandedIds() ?? []);
  const expandedTouched = useRef(false);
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
  const [detailOpenIds, setDetailOpenIds] = useState<Set<string>>(() => new Set());
  // v0.14.3: 一键清空全部账号（需二次确认） + 重登邮箱不一致提示。
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [reloginMismatch, setReloginMismatch] = useState<ReloginMismatchInfo | null>(null);

  // v0.13.6: mirror pool notices (e.g. 「额度已恢复，已自动唤醒」) into the card.
  useEffect(() => {
    return subscribePoolNotice((msg) => {
      if (!msg) return;
      setMessage(msg);
      setMessageTone(/暂未读取到|失败|无法|错误/.test(msg) ? "err" : "ok");
    });
  }, []);

  useEffect(() => subscribeReloginMismatch((info) => setReloginMismatch(info)), []);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  // v0.13.7: smart default expanded state (active / NEW / 需重登), overridable
  // by the user's own toggles persisted in localStorage.
  useEffect(() => {
    if (expandedTouched.current) return;
    if (expandedIds.length > 0) return;
    if (!pool.accounts.length) return;
    const defaults = defaultExpandedIds(pool);
    if (defaults.length) setExpandedIds(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool.accounts.map((a) => `${a.id}:${a.status}:${a.isNew ? 1 : 0}`).join(",")]);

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

  const toggleDetail = (id: string) => {
    setDetailOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpanded = (id: string) => {
    expandedTouched.current = true;
    setExpandedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      saveExpandedIds(next);
      return next;
    });
  };

  const expandAll = () => {
    expandedTouched.current = true;
    const all = pool.accounts.map((a) => a.id);
    setExpandedIds(all);
    saveExpandedIds(all);
  };

  const collapseAll = () => {
    expandedTouched.current = true;
    setExpandedIds([]);
    saveExpandedIds([]);
  };

  const allExpanded = pool.accounts.length > 0 && pool.accounts.every((a) => expandedIds.includes(a.id));

  const doRefresh = async (acc: MusePoolAccount) => {
    if (refreshingIds.has(acc.id)) return;
    markRefreshing(acc.id, true);
    show(`正在刷新「${primaryName(acc)}」额度…`, "info");
    try {
      const res = await refreshAccountQuota(acc.id, { allowBrowserFetch: true, manual: true });
      if (res.ok) show(`已刷新「${primaryName(acc)}」额度`, "ok");
      else show(museQuotaFailureNotice(primaryName(acc), res.error, res.errorDetail), "err");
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

  const doDisable = (acc: MusePoolAccount) => {
    const exhausted =
      acc.status === "exhausted" || isMuseQuotaExhausted(acc.quota);
    const res = disableAccount(acc.id, exhausted ? "quota_full" : "manual");
    if (!res.ok) {
      show("禁用失败：账号不存在", "err");
      return;
    }
    if (exhausted) {
      show(
        res.switchedTo
          ? `「${primaryName(acc)}」额度已满，已禁用并切换到下一个可用账号`
          : `「${primaryName(acc)}」额度已满，已禁用 · 额度恢复后自动唤醒`,
        "ok",
      );
    } else {
      show(`已禁用「${primaryName(acc)}」`, "ok");
    }
    if (res.switchedTo) void refreshMuseAuth().catch(() => undefined);
  };

  const doEnable = (acc: MusePoolAccount) => {
    if (enableAccount(acc.id)) {
      show(`已启用「${primaryName(acc)}」`, "ok");
      void refreshMuseAuth().catch(() => undefined);
      void doRefresh(acc);
    } else {
      show("启用失败：账号不存在", "err");
    }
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
      const wasEmail = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(editingLabel.trim());
      setEditingId(null);
      setEditingLabel("");
      show(wasEmail ? "登录邮箱已保存，点「刷新额度」读取额度" : "备注已更新", "ok");
    } else {
      show("备注不能为空", "err");
    }
  };

  // v0.14.7: clicking 待读取邮箱 (or 改名) opens the inline editor so she can
  // type the login email directly — never stuck on the placeholder.
  const beginAccountEdit = (acc: MusePoolAccount, seed = "") => {
    setEditingId(acc.id);
    setEditingLabel(seed);
    if (!expandedIds.includes(acc.id)) {
      expandedTouched.current = true;
      const next = [...expandedIds, acc.id];
      setExpandedIds(next);
      saveExpandedIds(next);
    }
  };

  const doFreshLogin = () => {
    const res = openMuseLoginForPool();
    if (res.ok) {
      show("正在打开登录页…请登录另一个 Muse.ai 账号（重复账号会自动识别并更新）", "info");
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
        `正在打开登录页…请登录「${accountDisplayLabel(acc)}」的 Muse.ai 账号（成功后原位更新，不新增账号）`,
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

  // v0.14.7: Android back closes this card's own confirm/paste/edit layer
  // before the surrounding Settings modal closes.
  useMuseBackHandler(() => {
    if (confirmClearAll) { setConfirmClearAll(false); return true; }
    if (confirmDeleteId) { setConfirmDeleteId(null); return true; }
    if (pasteOpen) { setPasteOpen(false); return true; }
    if (reloginMismatch) { setReloginMismatch(null); return true; }
    if (editingId) { setEditingId(null); return true; }
    return false;
  });

  return (
    <section
      className={`${isModal ? "muse-pool-embedded" : "glass rounded-[24px] p-4"} text-[var(--text)] ${className}`}
      data-liquid-glass={isModal ? undefined : "card"}
      aria-label="Muse 账号池"
    >
      {!isModal && (
        <button
          type="button"
          aria-expanded={open}
          aria-label="Muse 账号池（展开或收起）"
          onClick={() => setOpenState((v) => !v)}
          className="flex min-h-11 w-full items-center gap-2 text-left"
        >
          <img
            src={museLogo}
            alt="Muse"
            className="h-7 w-7 shrink-0 rounded-[10px] object-cover"
          />
          <span className="text-sm font-bold text-white">Muse 账号池</span>
          <span
            className="muse-pill muse-pill--sky shrink-0"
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
      )}

      {open && (
        <>
          <div className={`${isModal ? "mt-0" : "mt-3"} flex items-center gap-2`}>
            {pool.accounts.length >= 2 && (
              <button
                type="button"
                aria-label={allExpanded ? "全部收起账号卡片" : "全部展开账号卡片"}
                onClick={allExpanded ? collapseAll : expandAll}
                className="muse-soft-btn min-h-[36px] shrink-0 px-3 text-[11px]"
              >
                {allExpanded ? "全部收起" : "全部展开"}
              </button>
            )}
            <span className="flex-1" />
            <button
              type="button"
              aria-label="刷新全部账号额度"
              disabled={refreshingAll || pool.accounts.length === 0}
              onClick={() => void doRefreshAll()}
              className="muse-soft-btn min-h-[36px] shrink-0 px-3 text-[11px] disabled:opacity-45"
            >
              {refreshingAll ? "刷新中…" : "全部刷新"}
            </button>
            <button
              type="button"
              aria-label="清空全部账号"
              disabled={pool.accounts.length === 0}
              onClick={() => setConfirmClearAll(true)}
              className="min-h-[36px] shrink-0 rounded-full border border-rose-300/35 bg-rose-400/15 px-3 text-[11px] font-semibold text-[#FF92B0] transition active:scale-95 disabled:opacity-40"
            >
              清空全部
            </button>
          </div>

          {confirmClearAll && pool.accounts.length > 0 && (
            <div
              role="alertdialog"
              aria-label="确认清空全部账号"
              className="mt-2 rounded-[16px] border border-rose-300/30 bg-rose-500/15 px-3 py-2.5"
            >
              <p className="text-[11.5px] font-semibold leading-snug text-[#FFE3E8]">
                确定清空全部 {pool.accounts.length} 个账号？清空后需要重新登录
              </p>
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="取消清空全部账号"
                  onClick={() => setConfirmClearAll(false)}
                  className="min-h-8 flex-1 rounded-full border border-white/15 bg-white/[0.06] text-[11px] text-white/75"
                >
                  取消
                </button>
                <button
                  type="button"
                  aria-label="确认清空全部账号"
                  onClick={() => {
                    const res = clearAllAccounts();
                    setConfirmClearAll(false);
                    setExpandedIds([]);
                    show(`已清空全部 ${res.removed} 个账号，需要重新登录`, "ok");
                  }}
                  className="min-h-8 flex-1 rounded-full bg-rose-400/80 text-[11px] font-bold text-[#2A0A12]"
                >
                  确认清空
                </button>
              </div>
            </div>
          )}

          {reloginMismatch && (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center gap-2 rounded-[16px] border border-rose-300/30 bg-rose-500/15 px-3 py-2 text-[11px] leading-snug text-[#FFE3E8]"
            >
              <span className="min-w-0 flex-1">
                {reloginMismatch.notice}
              </span>
              <button
                type="button"
                aria-label={`重试重登 ${reloginMismatch.expectedEmail}`}
                onClick={() => {
                  const res = openReloginForPool(reloginMismatch.accountId);
                  if (res.ok) setReloginMismatch(null);
                  else show(res.error ?? "无法打开登录页", "err");
                }}
                className="min-h-8 shrink-0 rounded-full bg-rose-400/85 px-2.5 text-[10.5px] font-bold text-[#2A0A12]"
              >
                重试重登 {reloginMismatch.expectedEmail}
              </button>
              <button
                type="button"
                aria-label="关闭重登不一致提示"
                onClick={() => setReloginMismatch(null)}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 text-white/70"
              >
                ×
              </button>
            </div>
          )}

          {/* Auto-switch toggle */}
          <div className="muse-acc-toggle mt-2.5 flex items-center justify-between gap-3 rounded-[16px] px-3 py-2">
            <span className="text-xs font-semibold text-white/80">额度不足自动切换下一个号</span>
            <button
              type="button"
              role="switch"
              aria-checked={pool.autoSwitchOnQuota}
              aria-label="额度不足自动切换下一个号"
              onClick={() => setAutoSwitchOnQuota(!pool.autoSwitchOnQuota)}
              className={`muse-switch relative shrink-0 rounded-full ${
                pool.autoSwitchOnQuota ? "is-on" : ""
              }`}
            >
              <span className="muse-switch-knob rounded-full" />
            </button>
          </div>

          {pool.accounts.length === 0 ? (
            <p className="mt-3 rounded-[16px] border border-white/10 bg-white/[0.03] px-3 py-4 text-center text-xs leading-relaxed text-white/50">
              账号池还是空的。登录 Muse.ai 后当前账号会自动加入，也可以点下面的「+ 登录新账号」或「+ 粘贴 Cookie/Token」添加。
            </p>
          ) : (
            <ul className="muse-acc-list mt-3" aria-label="账号池账号列表">
              {pool.accounts.map((acc) => {
                const editing = editingId === acc.id;
                const displayStatus = deriveDisplayStatus(acc);
                const statusLabel = STATUS_LABEL[displayStatus];
                const expanded = expandedIds.includes(acc.id);
                const refreshing = refreshingIds.has(acc.id);
                const q = acc.quota;
                const hasData = hasMuseQuotaData(q);
                const pct = typeof q?.percentUsed === "number" ? q.percentUsed : null;
                const exhausted = acc.status === "exhausted" || isMuseQuotaExhausted(q);
                const authExpired = needsRelogin(acc);
                const resetText = resetShortLabel(q?.resetsAt ?? null);
                const summaryLine = quotaSummaryText(acc, refreshing);
                const avatarUrl = acc.profile?.avatarUrl;
                const initialChar = (primaryName(acc).match(/[A-Za-z0-9\u4e00-\u9fff]/)?.[0] ?? "M").toUpperCase();
                const detail = q?.errorDetail || q?.error || "";
                const detailShown = detailOpenIds.has(acc.id);
                return (
                  <li
                    key={acc.id}
                    className={`muse-acc-item ${expanded ? "is-expanded" : ""} ${
                      displayStatus === "active" ? "is-active" : ""
                    }`}
                    aria-label={`账号 ${primaryName(acc)}`}
                    data-account-email={acc.email || acc.profile?.email || ""}
                  >
                    {/* Row header: tap to expand/collapse the action tray */}
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`展开或收起账号 ${primaryName(acc)}`}
                      onClick={() => toggleExpanded(acc.id)}
                      className="muse-acc-row flex min-h-[64px] w-full items-center gap-2.5 text-left"
                    >
                      <span className="muse-acc-avatar shrink-0">
                        {avatarUrl ? (
                          <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <span className="muse-acc-initial" aria-hidden="true">
                            {initialChar}
                          </span>
                        )}
                        <span className={DOT_CLASS[displayStatus]} aria-hidden="true" />
                        <img src={museLogo} alt="" aria-hidden="true" className="muse-acc-badge" />
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          {primaryName(acc) === ACCOUNT_EMAIL_PLACEHOLDER && !editing ? (
                            <span
                              role="button"
                              tabIndex={0}
                              aria-label="待读取邮箱，点击填写登录邮箱"
                              title="点此填写登录邮箱（或备注）"
                              onClick={(e) => {
                                e.stopPropagation();
                                beginAccountEdit(acc);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  beginAccountEdit(acc);
                                }
                              }}
                              className="min-w-0 truncate text-[13px] font-bold text-white underline decoration-dotted decoration-white/40 underline-offset-2"
                            >
                              {primaryName(acc)}
                            </span>
                          ) : (
                            <span className="min-w-0 truncate text-[13px] font-bold text-white">
                              {primaryName(acc)}
                            </span>
                          )}
                          {acc.isNew === true && (
                            <span className="muse-new-pill shrink-0" aria-label="新添加的账号">
                              NEW
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-white/55">
                          {summaryLine}
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <span className="muse-acc-bar" aria-hidden="true">
                            <span
                              className="muse-acc-bar-fill"
                              style={{
                                width: `${
                                  q?.unlimited
                                    ? 100
                                    : pct != null
                                      ? Math.max(pct > 0 ? 4 : 0, Math.min(100, pct))
                                      : hasData
                                        ? 4
                                        : 0
                                }%`,
                                background: quotaBarColor(pct, exhausted),
                              }}
                            />
                          </span>
                          <span className="shrink-0 text-[10px] font-semibold text-white/50">
                            {q?.unlimited
                              ? "无限额度"
                              : pct != null
                                ? `已用 ${pct}%${q?.topupLabel ? " · +额外" : ""}`
                                : hasData
                                  ? q?.planValue || "已读取"
                                  : ""}
                          </span>
                        </span>
                      </span>

                      <span className="flex shrink-0 flex-col items-end gap-1">
                        {displayStatus === "invalid" ? (
                          <span
                            className={`${STATUS_CLASS[displayStatus]} muse-relogin-pill`}
                            title="点此重新登录"
                          >
                            {statusLabel}
                          </span>
                        ) : (
                          <span className={STATUS_CLASS[displayStatus]}>{statusLabel}</span>
                        )}
                        {resetText && displayStatus !== "disabled" ? (
                          <span className="text-[10px] text-white/40">{resetText}</span>
                        ) : (
                          <span className="text-[10px] text-white/35">Muse · 网页</span>
                        )}
                      </span>
                      <span className="muse-acc-chevron shrink-0" aria-hidden="true">
                        {expanded ? "▾" : "▸"}
                      </span>
                    </button>

                    {expanded && (
                      <div className="muse-acc-tray">
                        {secondaryIdentity(acc) && !editing && (
                          <p className="truncate text-[11px] text-white/45" title={secondaryIdentity(acc)}>
                            {secondaryIdentity(acc)}
                          </p>
                        )}

                        {/* Concise status / quota line + hidden raw diagnostics */}
                        <div className="mt-1.5 rounded-[14px] bg-white/[0.03] px-2.5 py-2">
                          {hasData ? (
                            <>
                              <p className="text-[11px] font-semibold text-white">
                                {quotaSummaryText(acc, refreshing)}
                              </p>
                              {q?.readAt ? (
                                <p className="mt-0.5 text-[10px] text-white/35">
                                  上次读取：{formatTime(q.readAt)}
                                </p>
                              ) : null}
                            </>
                          ) : (
                            <p className="text-[11px] font-semibold text-white/70">
                              {summaryLine}
                            </p>
                          )}
                          {authExpired && (
                            <p className="mt-0.5 text-[10px] font-semibold text-rose-200">
                              登录已失效 · 点下方「重新登录」更新该账号
                            </p>
                          )}
                          {acc.disabled === true && (
                            <p className="mt-0.5 text-[10px] text-white/50">
                              {acc.disabledReason === "quota_full"
                                ? "额度已满 · 恢复后自动唤醒"
                                : "已手动禁用 · 点「启用」恢复使用"}
                            </p>
                          )}
                          {acc.exhaustedReason && !authExpired && (
                            <p className="mt-0.5 break-words text-[10px] text-white/45">
                              {acc.exhaustedReason}
                              {acc.exhaustedAt ? ` · ${formatTime(acc.exhaustedAt)}` : ""}
                            </p>
                          )}
                          {detail && !authExpired ? (
                            <div className="mt-1">
                              <button
                                type="button"
                                aria-label={`查看账号 ${primaryName(acc)} 额度读取详情`}
                                aria-expanded={detailShown}
                                onClick={() => toggleDetail(acc.id)}
                                className="muse-detail-toggle text-[10px] text-white/40"
                              >
                                {detailShown ? "收起详情 ▴" : "详情 ▾"}
                              </button>
                              {detailShown && (
                                <p className="mt-1 break-words text-[10px] leading-relaxed text-white/40">
                                  {detail}
                                </p>
                              )}
                            </div>
                          ) : null}
                          {!hasData && !q?.error && !authExpired && acc.disabled !== true && (
                            <p className="mt-0.5 text-[10px] text-white/35">
                              点下方「刷新额度」读取该账号的实时额度
                            </p>
                          )}
                        </div>

                        {/* Action tray */}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {authExpired && (
                            <button
                              type="button"
                              aria-label={`重新登录账号 ${primaryName(acc)}`}
                              onClick={() => doRelogin(acc)}
                              className="muse-relogin-sticker min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px]"
                            >
                              重新登录
                            </button>
                          )}
                          {!acc.disabled && acc.status === "standby" && (
                            <button
                              type="button"
                              aria-label={`切换到账号 ${primaryName(acc)}`}
                              onClick={() => doSwitch(acc.id)}
                              className="muse-primary-btn min-h-[44px] shrink-0 whitespace-nowrap px-3.5 text-[12px]"
                            >
                              切换
                            </button>
                          )}
                          {(acc.status === "exhausted" || acc.status === "invalid") && acc.disabled !== true && (
                            <button
                              type="button"
                              aria-label={`恢复账号 ${primaryName(acc)} 可用`}
                              onClick={() => doReset(acc.id)}
                              className="muse-soft-btn min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px]"
                            >
                              恢复可用
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`刷新账号 ${primaryName(acc)} 额度`}
                            disabled={refreshing}
                            onClick={() => void doRefresh(acc)}
                            className="muse-soft-btn min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px] disabled:opacity-50"
                          >
                            {refreshing ? "读取中…" : "刷新额度"}
                          </button>
                          {acc.disabled === true ? (
                            <button
                              type="button"
                              aria-label={`启用账号 ${primaryName(acc)}`}
                              onClick={() => doEnable(acc)}
                              className="muse-enable-sticker min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px]"
                            >
                              启用
                            </button>
                          ) : (
                            <button
                              type="button"
                              aria-label={`禁用账号 ${primaryName(acc)}`}
                              onClick={() => doDisable(acc)}
                              className={`${
                                exhausted ? "muse-disable-sticker" : "muse-soft-btn"
                              } min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px]`}
                            >
                              禁用
                            </button>
                          )}
                          {!editing && (
                            <button
                              type="button"
                              aria-label={`重命名账号 ${primaryName(acc)}`}
                              onClick={() => beginAccountEdit(acc, acc.label)}
                              className="muse-soft-btn min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px]"
                            >
                              改名
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`删除账号 ${primaryName(acc)}`}
                            onClick={() => doDelete(acc.id)}
                            className={`${
                              confirmDeleteId === acc.id ? "muse-danger-btn" : "muse-soft-btn"
                            } min-h-[44px] shrink-0 whitespace-nowrap px-3 text-[12px]`}
                          >
                            {confirmDeleteId === acc.id ? "确认删除" : "删除"}
                          </button>
                        </div>

                        {editing && (
                          <div className="mt-2 flex min-w-0 items-center gap-1.5">
                            <input
                              aria-label="账号备注输入框"
                              value={editingLabel}
                              placeholder={primaryName(acc) === ACCOUNT_EMAIL_PLACEHOLDER || !editingLabel ? "输入登录邮箱（或备注）" : ""}
                              onChange={(e) => setEditingLabel(e.target.value)}
                              maxLength={60}
                              autoComplete="off"
                              className="min-h-[44px] min-w-0 flex-1 rounded-[14px] border border-white/15 bg-black/25 px-2.5 text-xs text-white outline-none placeholder:text-white/35 focus:border-cyan-300"
                            />
                            <button
                              type="button"
                              aria-label="保存账号备注"
                              onClick={() => saveRename(acc.id)}
                              className="muse-primary-btn min-h-[44px] shrink-0 rounded-full px-3 text-[12px] font-bold"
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
                              className="muse-soft-btn min-h-[44px] shrink-0 px-3 text-[12px]"
                            >
                              取消
                            </button>
                          </div>
                        )}
                      </div>
                    )}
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
              className="muse-primary-btn min-h-[44px] rounded-full px-4 text-xs font-bold"
            >
              + 登录新账号
            </button>
            <button
              type="button"
              aria-label="粘贴 Cookie 或 Token 添加新号"
              aria-expanded={pasteOpen}
              onClick={() => setPasteOpen((v) => !v)}
              className="muse-soft-btn min-h-[44px] rounded-full px-4 text-xs font-semibold"
            >
              + 粘贴 Cookie/Token
            </button>
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-white/40">
            「+ 登录新账号」会先保存当前账号，再打开全新登录页；重复登录同一个账号会自动识别并原位更新，不会多出一个重复账号。凭证只保存在本机，不会上传或写入日志。
          </p>

          {pasteOpen && (
            <div className="mt-2.5 rounded-[16px] border border-white/10 bg-black/25 p-3">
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
                className="w-full resize-y rounded-[12px] border border-white/15 bg-black/35 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-cyan-300"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-label="验证凭证并加入账号池"
                  disabled={busy}
                  onClick={() => void submitPaste()}
                  className="muse-primary-btn min-h-[44px] rounded-full px-4 text-[12px] font-bold disabled:opacity-50"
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
                  className="muse-soft-btn min-h-[44px] rounded-full px-3 text-[12px] disabled:opacity-30"
                >
                  清空
                </button>
              </div>
            </div>
          )}

          {message && (
            <p
              role="status"
              className={`mt-2.5 rounded-[14px] border px-3 py-2 text-[11px] leading-relaxed ${messageClass}`}
            >
              {message}
            </p>
          )}
        </>
      )}
    </section>
  );
}
