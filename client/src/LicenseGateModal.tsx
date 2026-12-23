// v0.11.1 → v0.13.8 — License gate modal + settings cards (Liquid Glass).
//
// v0.13.7:
//   • Q弹可爱风 (bouncy cute marshmallow) styling: white plump card, soft
//     pastel glossy shadows, springy press/pop motion, zero hand-drawn ink
//     borders or hard offset sticker blocks.
//   • Cute animated license error callout: 卡密错误 / 卡密过期 / 卡密无效 are
//     shown as a bouncy shake + pop sticker toast with a friendly 1-line copy
//     and a crisp 「知道了」 dismiss (also clears as soon as the user types).
//   • v0.13.4 behavior intact: direct license endpoint, zero cooldown
//     (LICENSE_BACKOFF_SECONDS = [], LICENSE_COOLDOWN_ENABLED = false).
import { useCallback, useEffect, useRef, useState } from "react";
import {
  LICENSE_CHECK_TICK_MS,
  LICENSE_REASON,
  type LicenseManager,
  type LicenseSnapshot,
  getLicenseManager,
  maskSecret,
  redactLicenseSecrets,
} from "./standalone/licenseClient";

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

let launchCheckStarted = false;

/** Full lifecycle hook (call once at the app shell root). */
export function useLicenseLifecycle(): {
  manager: LicenseManager | null;
  snap: LicenseSnapshot | null;
} {
  const [manager, setManager] = useState<LicenseManager | null>(null);
  const [snap, setSnap] = useState<LicenseSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    let unsub: (() => void) | undefined;
    let tick: ReturnType<typeof setInterval> | undefined;
    const onOnline = () => {
      void getLicenseManager().then((m) => {
        if (m.reverifyDue()) void m.verifyNow();
      });
    };
    void getLicenseManager().then((m) => {
      if (!alive) return;
      setManager(m);
      setSnap(m.getSnapshot());
      unsub = m.subscribe((s) => setSnap(s));
      if (!launchCheckStarted) {
        launchCheckStarted = true;
        // Launch silent re-verification of the cached key (offline grace keeps
        // an unexpired same-machine license usable when the network is down).
        void m.checkIfNeeded({ launch: true });
      }
      tick = setInterval(() => {
        if (m.reverifyDue()) void m.checkIfNeeded();
      }, LICENSE_CHECK_TICK_MS);
      window.addEventListener("online", onOnline);
    });
    return () => {
      alive = false;
      unsub?.();
      if (tick) clearInterval(tick);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  return { manager, snap };
}

/** Subscribe-only hook for the settings card (no extra network checks). */
export function useLicenseSnapshot(): {
  manager: LicenseManager | null;
  snap: LicenseSnapshot | null;
} {
  const [manager, setManager] = useState<LicenseManager | null>(null);
  const [snap, setSnap] = useState<LicenseSnapshot | null>(null);
  useEffect(() => {
    let alive = true;
    let unsub: (() => void) | undefined;
    void getLicenseManager().then((m) => {
      if (!alive) return;
      setManager(m);
      setSnap(m.getSnapshot());
      unsub = m.subscribe((s) => setSnap(s));
    });
    return () => {
      alive = false;
      unsub?.();
    };
  }, []);
  return { manager, snap };
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

function formatExpiry(expiresAt: number | null, permanent: boolean): string {
  if (permanent) return "永久有效";
  if (!expiresAt) return "到期时间以联网验证为准";
  try {
    const d = new Date(expiresAt);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `到期 ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
      d.getHours(),
    )}:${pad(d.getMinutes())}`;
  } catch {
    return "到期时间以联网验证为准";
  }
}

/* ------------------------------------------------------------------ */
/* v0.13.7 cute animated license error callout                         */
/* ------------------------------------------------------------------ */

export type LicenseErrorBubbleKind = "expired" | "mismatch" | "invalid" | "other";

export type LicenseErrorBubble = {
  kind: LicenseErrorBubbleKind;
  badge: string;
  title: string;
  copy: string;
};

/**
 * Classify a license failure reason into the cute animated callout copy:
 *   • 卡密过期 (expired)
 *   • 卡密错误 (mismatch / typo)
 *   • 卡密无效 (not found / disabled / bound elsewhere / invalid)
 */
export function classifyLicenseErrorBubble(reason: string): LicenseErrorBubble {
  const text = String(reason ?? "").trim();
  if (/过期|到期|expired/i.test(text)) {
    return {
      kind: "expired",
      badge: "⌛",
      title: "卡密过期",
      copy: "这张卡密已经到期啦，换张新的试试",
    };
  }
  if (/错误|不对|不匹配|mismatch|incorrect|wrong/i.test(text)) {
    return {
      kind: "mismatch",
      badge: "!",
      title: "卡密错误",
      copy: "卡密不太对哦，检查一下再试吧",
    };
  }
  if (/无效|不存在|未找到|找不到|invalid|not found|封禁|解绑|禁用|停用|其他设备|失效|篡改|令牌/i.test(text)) {
    return {
      kind: "invalid",
      badge: "?",
      title: "卡密无效",
      copy: "没找到这张有效卡密，确认下有没有输漏",
    };
  }
  return {
    kind: "other",
    badge: "!",
    title: "卡密验证失败",
    copy: text || "卡密验证失败，请稍后再试",
  };
}

function LicenseErrorSticker({
  reason,
  onDismiss,
}: {
  reason: string;
  onDismiss: () => void;
}) {
  const bubble = classifyLicenseErrorBubble(reason);
  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-label={`${bubble.title}：${bubble.copy}`}
      data-license-error-kind={bubble.kind}
      className={`license-error-sticker is-${bubble.kind}`}
    >
      <span className="license-error-sticker__badge" aria-hidden="true">
        {bubble.badge}
      </span>
      <span className="min-w-0 flex-1">
        <span className="license-error-sticker__title block">{bubble.title}</span>
        <span className="license-error-sticker__copy block">{bubble.copy}</span>
        {bubble.kind === "other" && reason !== bubble.copy ? (
          <span className="license-error-sticker__copy block break-words">{reason}</span>
        ) : null}
      </span>
      <button
        type="button"
        aria-label="知道了，关闭提示"
        className="license-error-sticker__close"
        onClick={onDismiss}
      >
        知道了
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Blocking gate modal                                                 */
/* ------------------------------------------------------------------ */

export function LicenseGateModal({
  manager,
  snap,
}: {
  manager: LicenseManager | null;
  snap: LicenseSnapshot | null;
}) {
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [dismissedReason, setDismissedReason] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const open = Boolean(snap?.needsGate);

  useEffect(() => {
    if (!open) {
      setShowKey(false);
      setDismissedReason("");
      return;
    }
    setShowKey(false);
    const t = window.setTimeout(() => inputRef.current?.focus(), 120);
    return () => {
      window.clearTimeout(t);
    };
  }, [open]);

  if (!open || !manager || !snap) return null;

  const verifying = snap.verifying;
  const canCancel = snap.license?.status === "valid" && snap.integrityOk;
  // v0.13.4: no anti-brute-force cooldown / countdown — the button is only
  // disabled while one activation HTTP request is actively in flight.
  const submit = async () => {
    if (!key.trim() || verifying || !snap.integrityOk) return;
    const next = await manager.activate(key);
    if (next.licensed) {
      setKey("");
      setShowKey(false);
    }
  };
  const rawReason = snap.reason || snap.lastError;
  const reason = redactLicenseSecrets(rawReason, [
    snap.license?.key,
    snap.machineId,
    snap.machineLabel,
  ]);
  // First launch /「更换卡密」are prompts, not errors — only show the cute
  // animated callout for a real failure reason.
  const showError =
    Boolean(reason) &&
    reason !== LICENSE_REASON.none &&
    reason !== "请输入新的卡密激活本机";
  const showBubble = showError && dismissedReason !== reason;
  const deviceCode =
    snap.machineLabel || snap.machineId.slice(0, 12).toUpperCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="卡密授权验证"
      data-license-gate=""
      className="fixed inset-0 z-[2147483000] grid place-items-center overflow-y-auto px-4 py-10"
      style={{
        background: "rgba(8, 6, 20, 0.48)",
        color: "#F5F3FF",
        fontFamily:
          '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
      }}
    >
      <div
        className="muse-q-pop relative w-full max-w-[420px] px-6 pb-6 pt-8"
        data-liquid-glass="modal"
        style={{
          background: "linear-gradient(145deg, rgba(34,28,70,0.72) 0%, rgba(26,22,54,0.64) 55%, rgba(26,22,54,0.68) 100%)",
          border: "1px solid rgba(255,255,255,0.42)",
          borderRightColor: "rgba(255,255,255,0.12)",
          borderBottomColor: "rgba(255,255,255,0.12)",
          borderRadius: 28,
          boxShadow:
            "0 26px 60px rgba(0,0,0,0.41), 0 8px 20px rgba(0,0,0,0.20), 0 1px 2px rgba(0,0,0,0.20), inset 0 1px 0 rgba(255,255,255,0.32), inset 0 -1px 0 rgba(0,0,0,0.20)",
          backdropFilter: "blur(28px) saturate(180%)",
          WebkitBackdropFilter: "blur(28px) saturate(180%)",
        }}
      >
        {/* Pastel decorative blobs */}
        <div
          aria-hidden="true"
          className="absolute left-[-10px] top-[-10px] h-[46px] w-[46px] rounded-full"
          style={{ background: "radial-gradient(circle at 35% 35%, #FFE9F1 0%, rgba(255,255,255,0.32) 100%)", opacity: 0.9 }}
        />
        <div
          aria-hidden="true"
          className="absolute right-[-8px] top-[26px] h-[26px] w-[26px] rounded-full"
          style={{ background: "radial-gradient(circle at 35% 35%, #EAF5FF 0%, #BAE0FF 100%)", opacity: 0.95 }}
        />

        {/* Cute padlock mascot with pastel cheeks */}
        <div className="relative flex justify-center">
          <svg
            width="98"
            height="84"
            viewBox="0 0 98 84"
            fill="none"
            aria-hidden="true"
            style={{ overflow: "visible" }}
          >
            <path
              d="M15 14.5l1.9 5 5 1.9-5 1.9-1.9 5-1.9-5-5-1.9 5-1.9 1.9-5Z"
              fill="#FFD76A"
            />
            <path
              d="M83.5 19.5l1.3 3.4 3.4 1.3-3.4 1.3-1.3 3.4-1.3-3.4-3.4-1.3 3.4-1.3 1.3-3.4Z"
              fill="#FF6B8B"
            />
            <circle cx="82" cy="62" r="3" fill="#0A84FF" />
            <circle cx="17" cy="63" r="3.2" fill="#7C4DFF" />
            <g transform="rotate(-4 49 46)">
              <path
                d="M37.5 37V29.5C37.5 22.8 42.4 17.5 49 17.5s11.5 5.3 11.5 12V37"
                stroke="#F5F3FF"
                strokeWidth="3"
                strokeLinecap="round"
                fill="none"
              />
              <rect
                x="23"
                y="36"
                width="52"
                height="36"
                rx="14"
                fill="#0A84FF"
              />
              <rect
                x="26"
                y="38.5"
                width="46"
                height="13"
                rx="6.5"
                fill="#FFFFFF"
                opacity="0.25"
              />
              <circle cx="40" cy="52.5" r="2.6" fill="#FFFFFF" />
              <circle cx="58" cy="52.5" r="2.6" fill="#FFFFFF" />
              <ellipse cx="34" cy="58.5" rx="4" ry="2.3" fill="#FFB7D0" />
              <ellipse cx="64" cy="58.5" rx="4" ry="2.3" fill="#FFB7D0" />
              <path
                d="M45.5 59c2 2.5 5 2.5 7 0"
                stroke="#FFFFFF"
                strokeWidth="2.2"
                strokeLinecap="round"
                fill="none"
              />
            </g>
          </svg>
        </div>

        <h1 className="mt-0.5 text-center text-[21px] font-bold tracking-tight" style={{ color: "#F5F3FF" }}>
          卡密授权
        </h1>
        <p className="mt-1 text-center text-[12px]" style={{ color: "rgba(235, 232, 255, 0.66)" }}>
          Muse无限画布 · 一卡一机绑定
        </p>

        {showBubble && (
          <LicenseErrorSticker reason={reason} onDismiss={() => setDismissedReason(reason)} />
        )}

        <label
          className="mt-4 block text-[12px] font-bold"
          style={{ color: "#F5F3FF" }}
          htmlFor="license-key-input"
        >
          卡密
        </label>
        <div className="relative mt-1.5">
          <input
            id="license-key-input"
            ref={inputRef}
            type={showKey ? "text" : "password"}
            aria-label="输入卡密"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              // v0.13.7: clear-on-type — typing a new key hides the callout.
              if (dismissedReason !== reason) setDismissedReason(reason);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
            placeholder="请输入卡密"
            className="w-full rounded-[18px] px-4 py-3 pr-12 text-[15px] outline-none"
            style={{
              border: "1.5px solid rgba(255,255,255,0.20)",
              background: "rgba(255,255,255,0.08)",
              color: "#F5F3FF",
              boxShadow: "inset 0 2px 6px rgba(0,0,0,0.20)",
            }}
          />
          <button
            type="button"
            aria-label={showKey ? "隐藏卡密" : "显示卡密"}
            aria-pressed={showKey}
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full transition active:scale-90"
            style={{
              color: "#F5F3FF",
              background: showKey ? "rgba(139,132,255,0.22)" : "transparent",
              border: showKey ? "1px solid rgba(255,255,255,0.32)" : "1px solid transparent",
            }}
          >
            {showKey ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M3 10c2.4-4 5.6-6 9-6s6.6 2 9 6c-2.4 4-5.6 6-9 6s-6.6-2-9-6Z"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="10" r="2.7" stroke="currentColor" strokeWidth="2.2" />
                <path d="M4 20L20 4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M3 10c2.4-4 5.6-6 9-6s6.6 2 9 6c-2.4 4-5.6 6-9 6s-6.6-2-9-6Z"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="10" r="2.7" stroke="currentColor" strokeWidth="2.2" />
              </svg>
            )}
          </button>
        </div>

        {/* Masked device-code pill: always ****, never the raw code */}
        <div className="mt-3">
          <div
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold"
            style={{
              background: "rgba(255,169,77,0.20)",
              color: "#FFD08A",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.7)",
            }}
          >
            <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <rect x="3" y="8" width="12" height="8" rx="2.4" stroke="currentColor" strokeWidth="2" />
              <path d="M6 8V6a3 3 0 0 1 6 0v2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>设备码：</span>
            <span className="font-mono tracking-[0.12em]">{maskSecret(deviceCode)}</span>
          </div>
        </div>

        <button
          type="button"
          aria-label="验证并激活本机"
          disabled={verifying || !key.trim() || !snap.integrityOk}
          onClick={() => void submit()}
          className="muse-primary-btn mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 px-4 text-[15px] font-bold disabled:opacity-50"
        >
          {verifying ? (
            <>
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
              />
              正在验证卡密…
            </>
          ) : (
            "验证并激活本机"
          )}
        </button>

        {canCancel && (
          <button
            type="button"
            aria-label="取消更换卡密"
            onClick={() => {
              setShowKey(false);
              manager.closeGateIfLicensed();
            }}
            className="muse-soft-btn mt-3 min-h-[44px] w-full px-4 text-[14px] font-bold"
          >
            取消
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Settings cards                                                      */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* v0.14.1: shared status hooks + modal-ready detail panels            */
/* ------------------------------------------------------------------ */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Row subtitle for the grouped Settings 「授权状态」 row. */
export function licenseRowSubtitle(snap: LicenseSnapshot | null): string {
  if (!snap) return "未授权 · 点击激活";
  const lic = snap.license;
  const licensed = snap.licensed && lic?.status === "valid";
  if (!licensed) return "未授权 · 点击激活";
  const planParts = (lic?.plan || "")
    .split(/[·・•]/)
    .map((s) => s.trim())
    .filter(Boolean);
  let expiry = "";
  if (lic?.permanent) expiry = "永久有效";
  else if (lic?.expiresAt) {
    const d = new Date(lic.expiresAt);
    expiry = `到期 ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  return ["已授权", planParts.join(" · "), expiry].filter(Boolean).join(" · ");
}

export type LicenseStatusInfo = {
  manager: LicenseManager | null;
  snap: LicenseSnapshot | null;
  licensed: boolean;
  lic: LicenseSnapshot["license"];
  label: string;
  deviceCode: string;
  subtitle: string;
  busy: boolean;
  reverify: () => Promise<void>;
};

export function useLicenseStatus(): LicenseStatusInfo {
  const { manager, snap } = useLicenseSnapshot();
  const [busy, setBusy] = useState(false);
  const lic = snap?.license ?? null;
  const licensed = Boolean(snap && snap.licensed && lic?.status === "valid");
  const rawLabel = snap
    ? licensed
      ? `${lic?.plan || "已授权"} · ${formatExpiry(lic?.expiresAt ?? null, Boolean(lic?.permanent))}`
      : snap.reason || LICENSE_REASON.none
    : "";
  const label = snap ? redactLicenseSecrets(rawLabel, [lic?.key, snap.machineId, snap.machineLabel]) : "";
  const deviceCode = snap ? snap.machineLabel || snap.machineId.slice(0, 12).toUpperCase() : "";
  const reverify = async () => {
    if (!manager || busy) return;
    setBusy(true);
    try {
      if (snap?.license?.key) await manager.verifyNow();
      else manager.openGate(LICENSE_REASON.none);
    } finally {
      setBusy(false);
    }
  };
  return {
    manager,
    snap,
    licensed,
    lic,
    label,
    deviceCode,
    subtitle: licenseRowSubtitle(snap),
    busy,
    reverify,
  };
}

/** Full 授权状态 controls (also embedded inside the independent modal). */
export function LicenseStatusDetails({
  status,
  compact = false,
}: {
  status: LicenseStatusInfo;
  compact?: boolean;
}) {
  const { manager, snap, licensed, lic, label, deviceCode, busy, reverify } = status;
  if (!snap) {
    return <p className="py-6 text-center text-xs text-white/50">正在读取授权状态…</p>;
  }
  return (
    <div className="muse-q-pop">
      <div className="flex items-center gap-2.5">
        <span className="settings-badge settings-badge--emerald" aria-hidden="true">
          钥
        </span>
        <span className="min-w-0 flex-1">
          {!compact && (
            <span className="block text-sm font-semibold" style={{ color: "#F5F3FF" }}>
              授权状态
            </span>
          )}
          <span
            className="block truncate text-xs"
            style={{ color: licensed ? "rgba(235, 232, 255, 0.66)" : "#FFD08A" }}
            aria-label={`授权状态：${licensed ? "已授权" : "未授权"}，${label}`}
          >
            {licensed ? "已授权" : "未授权"} · {label}
          </span>
        </span>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={{
            background: licensed ? "rgba(107,231,176,0.18)" : "rgba(255,169,77,0.20)",
            color: licensed ? "#8CF0C4" : "#FFD08A",
          }}
        >
          {licensed ? "已授权" : "需激活"}
        </span>
      </div>
      <div
        className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]"
        style={{ color: "rgba(235, 232, 255, 0.66)" }}
      >
        <span>
          卡密：
          <span className="font-mono font-semibold tracking-[0.08em]" style={{ color: "#F5F3FF" }}>
            {maskSecret(lic?.key ?? "")}
          </span>
        </span>
        <span>
          绑定设备码：
          <span className="font-mono font-semibold tracking-[0.08em]" style={{ color: "#F5F3FF" }}>
            {maskSecret(deviceCode)}
          </span>
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label="重新验证卡密"
          disabled={busy || snap.verifying}
          onClick={() => void reverify()}
          className="muse-primary-btn min-h-[40px] rounded-full px-4 py-1 text-[12px] font-bold disabled:opacity-50"
        >
          {busy || snap.verifying ? "验证中…" : "重新验证"}
        </button>
        <button
          type="button"
          aria-label="更换卡密"
          onClick={() => manager?.openGate("请输入新的卡密激活本机")}
          className="muse-soft-btn min-h-[40px] rounded-full px-4 py-1 text-[12px] font-bold"
        >
          更换卡密
        </button>
      </div>
    </div>
  );
}

export function LicenseStatusCard() {
  const status = useLicenseStatus();
  if (!status.snap) return null;
  return (
    <section
      className="mt-4 rounded-[24px] p-4"
      data-liquid-glass="card"
      style={{
        background: "linear-gradient(145deg, rgba(34,28,70,0.72) 0%, rgba(26,22,54,0.64) 55%, rgba(26,22,54,0.68) 100%)",
        border: "1px solid rgba(255,255,255,0.42)",
        borderRightColor: "rgba(255,255,255,0.12)",
        borderBottomColor: "rgba(255,255,255,0.12)",
        boxShadow:
          "0 20px 44px rgba(0,0,0,0.34), 0 6px 16px rgba(0,0,0,0.20), 0 1px 2px rgba(0,0,0,0.20), inset 0 1px 0 rgba(255,255,255,0.32), inset 0 -1px 0 rgba(0,0,0,0.20)",
        backdropFilter: "blur(28px) saturate(180%)",
        WebkitBackdropFilter: "blur(28px) saturate(180%)",
        color: "#F5F3FF",
      }}
      aria-label="授权状态"
    >
      <LicenseStatusDetails status={status} />
    </section>
  );
}

export type KeepAliveState = {
  supported: boolean;
  ignoring: boolean | null;
  refresh: () => void;
  request: () => void;
};

export function useKeepAlive(): KeepAliveState {
  const bridge =
    typeof window !== "undefined" ? window.MuseAndroid : undefined;
  const supported = Boolean(
    bridge && (bridge.requestIgnoreBatteryOptimizations || bridge.isIgnoringBatteryOptimizations),
  );
  const [ignoring, setIgnoring] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    if (!bridge?.isIgnoringBatteryOptimizations) return;
    try {
      setIgnoring(Boolean(bridge.isIgnoringBatteryOptimizations()));
    } catch {
      setIgnoring(null);
    }
  }, [bridge]);

  useEffect(() => {
    refresh();
    if (typeof document === "undefined") return;
    const onVis = () => refresh();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [refresh]);

  const request = useCallback(() => {
    try {
      bridge?.requestIgnoreBatteryOptimizations?.();
    } catch {
      /* ignore */
    }
    window.setTimeout(refresh, 1200);
  }, [bridge, refresh]);

  return { supported, ignoring, refresh, request };
}

export function keepAliveRowSubtitle(state: { supported: boolean; ignoring: boolean | null }): string {
  if (!state.supported) return "全自动 / 生成时自动启用前台保活";
  return state.ignoring ? "已加入白名单" : "未加入白名单 · 切后台可能暂停";
}

/** Full 后台保活 explanation + 开启后台白名单 button. */
export function KeepAliveDetails({
  state,
  compact = false,
}: {
  state: KeepAliveState;
  compact?: boolean;
}) {
  const { supported, ignoring, request } = state;
  return (
    <div className="muse-q-pop">
      <div className="flex items-center gap-2.5">
        <span className="settings-badge settings-badge--amber" aria-hidden="true">
          活
        </span>
        <span className="min-w-0 flex-1">
          {!compact && (
            <span className="block text-sm font-semibold" style={{ color: "#F5F3FF" }}>
              后台保活
            </span>
          )}
          <span className="block text-xs leading-relaxed" style={{ color: "rgba(235, 232, 255, 0.66)" }}>
            {!supported
              ? "全自动 / 生成时自动启用前台保活；后台白名单在安卓 App 内设置"
              : ignoring
                ? "已加入后台白名单（电池优化已关闭）"
                : "未加入白名单：切到别的应用时系统可能暂停生成"}
          </span>
        </span>
        {supported && (
          <button
            type="button"
            aria-label="开启后台白名单"
            onClick={request}
            className={`${ignoring ? "muse-soft-btn" : "muse-primary-btn"} min-h-[40px] shrink-0 rounded-full px-3 text-[12px] font-bold`}
          >
            {ignoring ? "已开启" : "开启后台白名单"}
          </button>
        )}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed" style={{ color: "rgba(235, 232, 255, 0.66)" }}>
        创作进行中会自动显示一条低优先级常驻通知并保持唤醒；部分厂商（vivo / OPPO / 小米等）还需在系统设置里允许「自启动 / 后台高耗电」。
      </p>
    </div>
  );
}

export function KeepAliveStatusCard() {
  const state = useKeepAlive();
  return (
    <section
      className="mt-4 rounded-[24px] p-4"
      data-liquid-glass="card"
      style={{
        background: "linear-gradient(145deg, rgba(34,28,70,0.72) 0%, rgba(26,22,54,0.64) 55%, rgba(26,22,54,0.68) 100%)",
        border: "1px solid rgba(255,255,255,0.42)",
        borderRightColor: "rgba(255,255,255,0.12)",
        borderBottomColor: "rgba(255,255,255,0.12)",
        boxShadow:
          "0 20px 44px rgba(0,0,0,0.34), 0 6px 16px rgba(0,0,0,0.20), 0 1px 2px rgba(0,0,0,0.20), inset 0 1px 0 rgba(255,255,255,0.32), inset 0 -1px 0 rgba(0,0,0,0.20)",
        backdropFilter: "blur(28px) saturate(180%)",
        WebkitBackdropFilter: "blur(28px) saturate(180%)",
        color: "#F5F3FF",
      }}
      aria-label="后台保活"
    >
      <KeepAliveDetails state={state} />
    </section>
  );
}
