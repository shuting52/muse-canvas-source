// v0.11.1 — Hand-drawn cute card-key license gate + minimalist settings cards.
//
// Renders:
//   - LicenseGateModal: blocking first-launch / invalid-license modal asking
//     for 卡密 (warm cream sketchbook card, hand-drawn charcoal ink, cute
//     mascot, masked password input with eye toggle, device code always ****).
//   - LicenseStatusCard: compact 授权状态 row for the 设置 (me) tab (v0.11.3
//     hand-drawn cute sketchbook card; 卡密 and 设备码 both shown as ****).
//   - KeepAliveStatusCard: compact Android battery-whitelist row for 设置.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  LICENSE_CHECK_TICK_MS,
  LICENSE_REASON,
  formatCooldownWait,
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
  const [nowTick, setNowTick] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const open = Boolean(snap?.needsGate);

  useEffect(() => {
    if (!open) {
      setShowKey(false);
      return;
    }
    setShowKey(false);
    setNowTick(Date.now());
    const t = window.setTimeout(() => inputRef.current?.focus(), 120);
    // v0.11.2: live countdown tick while the anti-brute-force cooldown is active.
    const tick = window.setInterval(() => setNowTick(Date.now()), 500);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(tick);
    };
  }, [open]);

  if (!open || !manager || !snap) return null;

  const verifying = snap.verifying;
  const canCancel = snap.license?.status === "valid" && snap.integrityOk;
  const cooldownRemainingSec =
    snap.cooldownUntil > 0
      ? Math.max(0, Math.ceil((snap.cooldownUntil - nowTick) / 1000))
      : 0;
  const lockedOut = cooldownRemainingSec > 0;
  const submit = async () => {
    if (!key.trim() || verifying || lockedOut || !snap.integrityOk) return;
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
  // First launch /「更换卡密」are prompts, not errors — only show the coral
  // doodle bubble for a real failure reason.
  const showError =
    Boolean(reason) &&
    reason !== LICENSE_REASON.none &&
    reason !== "请输入新的卡密激活本机";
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
        background: "#FFF8E8",
        backgroundImage: "radial-gradient(#E7DEC9 1.2px, transparent 1.2px)",
        backgroundSize: "18px 18px",
        color: "#2D2A26",
        fontFamily:
          '"Comic Sans MS", "Chalkboard SE", "Kaiti SC", "STKaiti", "KaiTi", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
      }}
    >
      <div
        className="relative w-full max-w-[420px] px-6 pb-6 pt-8"
        style={{
          background: "#FFFDF7",
          border: "2.5px solid #2D2A26",
          borderRadius: "26px 32px 24px 30px / 28px 24px 32px 26px",
          boxShadow: "4px 5px 0 #2D2A26",
        }}
      >
        {/* Tilted pastel washi-tape strip */}
        <div
          aria-hidden="true"
          className="absolute left-1/2 top-[-15px] h-[26px] w-[118px] -translate-x-1/2 -rotate-2"
          style={{
            background:
              "repeating-linear-gradient(135deg, #FFE58F 0px, #FFE58F 8px, #FFD86B 8px, #FFD86B 16px)",
            border: "1.5px solid rgba(45,42,38,0.38)",
            borderRadius: "3px 5px 4px 6px",
            boxShadow: "1px 2px 0 rgba(45,42,38,0.18)",
          }}
        />

        {/* Hand-drawn cheerful padlock mascot with blush cheeks + sparkles */}
        <div className="flex justify-center">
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
              fill="#FFE58F"
              stroke="#2D2A26"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <path
              d="M83.5 19.5l1.3 3.4 3.4 1.3-3.4 1.3-1.3 3.4-1.3-3.4-3.4-1.3 3.4-1.3 1.3-3.4Z"
              fill="#FFD9CF"
              stroke="#2D2A26"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <circle cx="82" cy="62" r="2.4" fill="#7CC4FA" stroke="#2D2A26" strokeWidth="1.8" />
            <circle cx="17" cy="63" r="2.6" fill="#FFB7B2" stroke="#2D2A26" strokeWidth="1.8" />
            <g transform="rotate(-4 49 46)">
              <path
                d="M37.5 37V29.5C37.5 22.8 42.4 17.5 49 17.5s11.5 5.3 11.5 12V37"
                stroke="#2D2A26"
                strokeWidth="3.2"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d="M33.5 36.5h31c6.1 0 10.8 4.4 10.8 10.6v13.8c0 6.2-4.7 10.6-10.8 10.6h-31c-6.1 0-10.8-4.4-10.8-10.6V47.1c0-6.2 4.7-10.6 10.8-10.6Z"
                fill="#7CC4FA"
                stroke="#2D2A26"
                strokeWidth="2.6"
                strokeLinejoin="round"
              />
              <path
                d="M37 45.5c1.8-2.2 4.7-2.2 6.5 0"
                stroke="#FFFDF7"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.8"
              />
              <circle cx="40" cy="51.5" r="2.5" fill="#2D2A26" />
              <circle cx="58" cy="51.5" r="2.5" fill="#2D2A26" />
              <ellipse cx="34.5" cy="57" rx="3.8" ry="2.2" fill="#FFB7B2" />
              <ellipse cx="63.5" cy="57" rx="3.8" ry="2.2" fill="#FFB7B2" />
              <path
                d="M45.5 57.5c2 2.5 5 2.5 7 0"
                stroke="#2D2A26"
                strokeWidth="2.1"
                strokeLinecap="round"
                fill="none"
              />
            </g>
          </svg>
        </div>

        <h1 className="mt-0.5 text-center text-[21px] font-bold tracking-tight" style={{ color: "#2D2A26" }}>
          卡密授权
        </h1>
        <svg aria-hidden="true" width="94" height="8" viewBox="0 0 94 8" className="mx-auto mt-0.5 block">
          <path
            d="M3 5c16-3 32 2 49-1 13-2 26 1 39-1"
            stroke="#7CC4FA"
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
        <p className="mt-1.5 text-center text-[12px]" style={{ color: "#6B5F54" }}>
          Muse无限画布 · 一卡一机绑定
        </p>

        {showError && (
          <p
            role="alert"
            aria-live="polite"
            className="mt-4 px-3.5 py-2.5 text-center text-[13px] leading-relaxed"
            style={{
              border: "2px solid #2D2A26",
              borderRadius: "18px 22px 16px 20px / 20px 16px 22px 18px",
              background: "#FFD9CF",
              color: "#7A2E21",
              boxShadow: "2px 2px 0 #2D2A26",
            }}
          >
            {reason}
          </p>
        )}

        <label
          className="mt-4 block text-[12px] font-bold"
          style={{ color: "#2D2A26" }}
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
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
            placeholder="请输入卡密"
            className="w-full rounded-2xl px-4 py-3 pr-12 text-[15px] outline-none"
            style={{
              border: "2px solid #2D2A26",
              borderRadius: "18px 22px 18px 21px / 21px 18px 22px 18px",
              background: "#FFFEFB",
              color: "#2D2A26",
              boxShadow: "inset 0 -2px 0 rgba(45,42,38,0.06)",
            }}
          />
          <button
            type="button"
            aria-label={showKey ? "隐藏卡密" : "显示卡密"}
            aria-pressed={showKey}
            onClick={() => setShowKey((v) => !v)}
            className="absolute right-2 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full transition active:scale-95"
            style={{
              color: "#2D2A26",
              background: showKey ? "#FFE58F" : "transparent",
              border: showKey ? "1.5px solid #2D2A26" : "1.5px solid transparent",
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
              border: "2px solid #2D2A26",
              background: "#FFF3C4",
              borderRadius: "999px 950px 999px 960px / 920px 999px 940px 999px",
              boxShadow: "2px 2px 0 #2D2A26",
              color: "#2D2A26",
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
          disabled={verifying || lockedOut || !key.trim() || !snap.integrityOk}
          onClick={() => void submit()}
          className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold transition active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_#2D2A26] disabled:translate-x-0 disabled:translate-y-0 disabled:opacity-50"
          style={{
            background: "#7CC4FA",
            color: "#2D2A26",
            border: "2.5px solid #2D2A26",
            borderRadius: "20px 24px 19px 23px / 23px 19px 24px 20px",
            boxShadow: "3px 3px 0 #2D2A26",
          }}
        >
          {verifying ? (
            <>
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-[#2D2A26]/25 border-t-[#2D2A26]"
              />
              正在验证卡密…
            </>
          ) : lockedOut ? (
            formatCooldownWait(cooldownRemainingSec)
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
            className="mt-3 min-h-11 w-full rounded-2xl px-4 text-[14px] font-bold transition active:translate-y-[1px]"
            style={{
              border: "2px solid #2D2A26",
              color: "#2D2A26",
              background: "#FFFDF7",
              borderRadius: "18px 22px 18px 20px / 20px 18px 22px 18px",
            }}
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

export function LicenseStatusCard() {
  const { manager, snap } = useLicenseSnapshot();
  const [busy, setBusy] = useState(false);
  if (!snap) return null;
  const lic = snap.license;
  const licensed = snap.licensed && lic?.status === "valid";
  const rawLabel = licensed
    ? `${lic?.plan || "已授权"} · ${formatExpiry(lic?.expiresAt ?? null, Boolean(lic?.permanent))}`
    : snap.reason || LICENSE_REASON.none;
  const label = redactLicenseSecrets(rawLabel, [
    lic?.key,
    snap.machineId,
    snap.machineLabel,
  ]);
  const deviceCode =
    snap.machineLabel || snap.machineId.slice(0, 12).toUpperCase();

  const reverify = async () => {
    if (!manager || busy) return;
    setBusy(true);
    try {
      if (snap.license?.key) await manager.verifyNow();
      else manager.openGate(LICENSE_REASON.none);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="mt-4 rounded-[24px] p-4"
      style={{
        background: "#FFFEF9",
        border: "2px solid #2D2A26",
        borderRadius: "20px 24px 18px 22px / 22px 18px 24px 20px",
        boxShadow: "3px 3.5px 0 #2D2A26",
        color: "#2D2A26",
      }}
      aria-label="授权状态"
    >
      <div className="flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center text-[13px] font-bold"
          style={{
            background: licensed ? "#7CC4FA" : "#FFE58F",
            color: "#2D2A26",
            border: "2px solid #2D2A26",
            borderRadius: "10px 12px 10px 11px / 11px 10px 12px 10px",
            boxShadow: "1.5px 2px 0 #2D2A26",
          }}
          aria-hidden="true"
        >
          钥
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold" style={{ color: "#2D2A26" }}>
            授权状态
          </span>
          <span
            className="block truncate text-xs"
            style={{ color: licensed ? "#4A443C" : "#8A5A00" }}
            aria-label={`授权状态：${licensed ? "已授权" : "未授权"}，${label}`}
          >
            {licensed ? "已授权" : "未授权"} · {label}
          </span>
        </span>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={{
            background: licensed ? "#D1FADF" : "#FFF0B3",
            color: licensed ? "#067647" : "#8A5A00",
            border: "1.8px solid #2D2A26",
            boxShadow: "1.5px 2px 0 #2D2A26",
          }}
        >
          {licensed ? "已授权" : "需激活"}
        </span>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style={{ color: "#6E665C" }}>
        <span>
          卡密：
          <span className="font-mono font-semibold tracking-[0.08em]" style={{ color: "#2D2A26" }}>
            {maskSecret(lic?.key ?? "")}
          </span>
        </span>
        <span>
          绑定设备码：
          <span className="font-mono font-semibold tracking-[0.08em]" style={{ color: "#2D2A26" }}>
            {maskSecret(deviceCode)}
          </span>
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="重新验证卡密"
          disabled={busy || snap.verifying}
          onClick={() => void reverify()}
          className="min-h-8 rounded-full px-3 py-1 text-[12px] font-bold disabled:opacity-50"
          style={{
            border: "2px solid #2D2A26",
            color: "#2D2A26",
            background: "#7CC4FA",
            boxShadow: "2px 2.5px 0 #2D2A26",
          }}
        >
          {busy || snap.verifying ? "验证中…" : "重新验证"}
        </button>
        <button
          type="button"
          aria-label="更换卡密"
          onClick={() => manager?.openGate("请输入新的卡密激活本机")}
          className="min-h-8 rounded-full px-3 py-1 text-[12px] font-bold"
          style={{
            border: "2px solid #2D2A26",
            color: "#2D2A26",
            background: "#FFFFFF",
            boxShadow: "2px 2.5px 0 #2D2A26",
          }}
        >
          更换卡密
        </button>
      </div>
    </section>
  );
}

export function KeepAliveStatusCard() {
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

  return (
    <section
      className="mt-4 rounded-[24px] p-4"
      style={{
        background: "#FFFEF9",
        border: "2px solid #2D2A26",
        borderRadius: "20px 24px 18px 22px / 22px 18px 24px 20px",
        boxShadow: "3px 3.5px 0 #2D2A26",
        color: "#2D2A26",
      }}
      aria-label="后台保活"
    >
      <div className="flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center text-[13px] font-bold"
          style={{
            background: ignoring ? "#D1FADF" : "#FFE58F",
            color: "#2D2A26",
            border: "2px solid #2D2A26",
            borderRadius: "10px 12px 10px 11px / 11px 10px 12px 10px",
            boxShadow: "1.5px 2px 0 #2D2A26",
          }}
          aria-hidden="true"
        >
          活
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold" style={{ color: "#2D2A26" }}>
            后台保活
          </span>
          <span className="block text-xs leading-relaxed" style={{ color: "#6E665C" }}>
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
            onClick={() => {
              try {
                bridge?.requestIgnoreBatteryOptimizations?.();
              } catch {
                /* ignore */
              }
              window.setTimeout(refresh, 1200);
            }}
            className="min-h-9 shrink-0 rounded-full px-3 text-[12px] font-bold"
            style={{
              background: ignoring ? "#D1FADF" : "#7CC4FA",
              color: "#2D2A26",
              border: "2px solid #2D2A26",
              boxShadow: "2px 2.5px 0 #2D2A26",
            }}
          >
            {ignoring ? "已开启" : "开启后台白名单"}
          </button>
        )}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed" style={{ color: "#6E665C" }}>
        创作进行中会自动显示一条低优先级常驻通知并保持唤醒；部分厂商（vivo / OPPO / 小米等）还需在系统设置里允许「自启动 / 后台高耗电」。
      </p>
    </section>
  );
}
