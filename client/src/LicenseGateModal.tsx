// v0.11.0 — Pure-white minimalist card-key license gate + settings cards.
//
// Renders:
//   - LicenseGateModal: blocking first-launch / invalid-license modal asking
//     for 卡密 (pure white #FFFFFF, 1px #E6E8EC border, #2563EB accent).
//   - LicenseStatusCard: compact 授权状态 row for the 设置 (me) tab.
//   - KeepAliveStatusCard: compact Android battery-whitelist row for 设置.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  LICENSE_CHECK_TICK_MS,
  LICENSE_REASON,
  type LicenseManager,
  type LicenseSnapshot,
  getLicenseManager,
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
  const inputRef = useRef<HTMLInputElement | null>(null);
  const open = Boolean(snap?.needsGate);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 120);
    return () => window.clearTimeout(t);
  }, [open]);

  if (!open || !manager || !snap) return null;

  const verifying = snap.verifying;
  const canCancel = snap.license?.status === "valid";
  const submit = async () => {
    if (!key.trim() || verifying) return;
    const next = await manager.activate(key);
    if (next.licensed) setKey("");
  };
  const reason = snap.reason || snap.lastError;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="卡密授权验证"
      data-license-gate=""
      className="fixed inset-0 z-[2147483000] grid place-items-center overflow-y-auto bg-white px-4 py-8"
      style={{
        background: "#FFFFFF",
        color: "#111827",
        fontFamily:
          '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
      }}
    >
      <div
        className="w-full max-w-[420px] rounded-2xl border bg-white p-6"
        style={{
          borderColor: "#E6E8EC",
          boxShadow: "0 1px 2px rgba(0,0,0,0.04), 0 12px 32px rgba(17,24,39,0.06)",
        }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="grid h-9 w-9 place-items-center rounded-xl text-[15px] font-bold"
            style={{ background: "#2563EB", color: "#ffffff" }}
            aria-hidden="true"
          >
            钥
          </span>
          <div className="min-w-0">
            <h1 className="text-[18px] font-semibold tracking-tight" style={{ color: "#111827" }}>
              卡密授权
            </h1>
            <p className="text-[12px]" style={{ color: "#6B7280" }}>
              Muse无限画布 · 一卡一机绑定
            </p>
          </div>
        </div>

        {reason && (
          <p
            role="alert"
            className="mt-4 rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed"
            style={{
              borderColor: "#FECACA",
              background: "#FEF2F2",
              color: "#B91C1C",
            }}
          >
            {reason}
          </p>
        )}

        <label className="mt-4 block text-[12px] font-medium" style={{ color: "#6B7280" }} htmlFor="license-key-input">
          卡密
        </label>
        <input
          id="license-key-input"
          ref={inputRef}
          aria-label="输入卡密"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          placeholder="请输入卡密，例如 XXXX-XXXX-XXXX-XXXX"
          className="mt-1.5 w-full rounded-xl border px-3.5 py-3 text-[15px] outline-none"
          style={{ borderColor: "#E6E8EC", color: "#111827", background: "#FFFFFF" }}
        />

        <div
          className="mt-3 rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed"
          style={{ borderColor: "#E6E8EC", background: "#F7F8FA", color: "#6B7280" }}
        >
          <div>
            本机设备码：
            <span className="font-mono font-semibold" style={{ color: "#111827" }}>
              {snap.machineLabel || snap.machineId.slice(0, 12).toUpperCase()}
            </span>
          </div>
          <div className="mt-1">
            每张卡密只绑定一台设备；换设备需先在后台解绑。已激活且未过期的授权，6 小时内再次打开不会重复弹窗。
          </div>
        </div>

        <button
          type="button"
          aria-label="验证并激活本机"
          disabled={verifying || !key.trim()}
          onClick={() => void submit()}
          className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold text-white transition active:scale-[0.99] disabled:opacity-50"
          style={{ background: "#2563EB" }}
        >
          {verifying ? (
            <>
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white"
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
            onClick={() => manager.closeGateIfLicensed()}
            className="mt-2 min-h-11 w-full rounded-xl border px-4 text-[14px] font-medium"
            style={{ borderColor: "#E6E8EC", color: "#6B7280" }}
          >
            取消
          </button>
        )}

        <p className="mt-4 text-[11px] leading-relaxed" style={{ color: "#6B7280" }}>
          验证需联网（卡密服务器 license.chengshuting.eu.cc）。网络暂时不可用时，本机已验证且未过期的授权可离线宽限使用；卡密过期、被封禁、解绑或绑定到其他设备时，本机授权会立即失效。
        </p>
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
  const label = licensed
    ? `${lic?.plan || "已授权"} · ${formatExpiry(lic?.expiresAt ?? null, Boolean(lic?.permanent))}`
    : snap.reason || LICENSE_REASON.none;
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
      className="mt-4 rounded-[24px] border bg-white p-4"
      style={{ borderColor: "#E6E8EC", boxShadow: "0 1px 2px rgba(0,0,0,0.04)" }}
      aria-label="授权状态"
    >
      <div className="flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[13px] font-bold"
          style={{ background: licensed ? "#2563EB" : "#9CA3AF", color: "#ffffff" }}
          aria-hidden="true"
        >
          钥
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold" style={{ color: "#111827" }}>
            授权状态
          </span>
          <span
            className="block truncate text-xs"
            style={{ color: licensed ? "#374151" : "#B45309" }}
            aria-label={`授权状态：${licensed ? "已授权" : "未授权"}，${label}`}
          >
            {licensed ? "已授权" : "未授权"} · {label}
          </span>
        </span>
        <span
          className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={{
            background: licensed ? "#EFF6FF" : "#FEF3C7",
            color: licensed ? "#2563EB" : "#92400E",
          }}
        >
          {licensed ? "已授权" : "需激活"}
        </span>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style={{ color: "#6B7280" }}>
        <span>
          绑定设备码：
          <span className="font-mono font-semibold" style={{ color: "#111827" }}>{deviceCode}</span>
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="重新验证卡密"
          disabled={busy || snap.verifying}
          onClick={() => void reverify()}
          className="min-h-8 rounded-lg border px-2.5 py-1 text-[12px] font-medium disabled:opacity-50"
          style={{ borderColor: "#E6E8EC", color: "#2563EB", background: "#FFFFFF" }}
        >
          {busy || snap.verifying ? "验证中…" : "重新验证"}
        </button>
        <button
          type="button"
          aria-label="更换卡密"
          onClick={() => manager?.openGate("请输入新的卡密激活本机")}
          className="min-h-8 rounded-lg border px-2.5 py-1 text-[12px] font-medium"
          style={{ borderColor: "#E6E8EC", color: "#111827", background: "#FFFFFF" }}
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
      className="mt-4 rounded-[24px] border bg-white p-4"
      style={{ borderColor: "#E6E8EC", boxShadow: "0 1px 2px rgba(0,0,0,0.04)" }}
      aria-label="后台保活"
    >
      <div className="flex items-center gap-2.5">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[13px] font-bold"
          style={{ background: ignoring ? "#2563EB" : "#9CA3AF", color: "#ffffff" }}
          aria-hidden="true"
        >
          活
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold" style={{ color: "#111827" }}>
            后台保活
          </span>
          <span className="block text-xs leading-relaxed" style={{ color: "#6B7280" }}>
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
            className="min-h-9 shrink-0 rounded-lg px-3 text-[12px] font-semibold"
            style={{ background: ignoring ? "#9CA3AF" : "#2563EB", color: "#ffffff" }}
          >
            {ignoring ? "已开启" : "开启后台白名单"}
          </button>
        )}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed" style={{ color: "#6B7280" }}>
        创作进行中会自动显示一条低优先级常驻通知并保持唤醒；部分厂商（vivo / OPPO / 小米等）还需在系统设置里允许「自启动 / 后台高耗电」。
      </p>
    </section>
  );
}
