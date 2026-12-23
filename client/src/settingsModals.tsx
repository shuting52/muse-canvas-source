// v0.14.1 — independent Liquid Glass modal sheets for the grouped Settings rows
// (直连模式 / Muse 账号池 / 授权状态 / 后台保活).
//
// Pure CSS Liquid Glass: soft backdrop scrim (rgba(15,23,42,0.22)) + rounded
// frosted white sheet with a 1px specular rim + header title, close 「×」
// button, smooth scale/fade enter animation and a scrollable body bounded by
// max-height: 82vh so tall lists (Muse 账号池) scroll smoothly without clipping.
import { useEffect, type ReactNode } from "react";
import { IconX } from "./icons";

export function SettingsModal({
  title,
  onClose,
  children,
  ariaLabel,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  ariaLabel?: string;
  testId?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="lg-modal-scrim fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="presentation"
      data-settings-modal={testId ?? title}
      onClick={onClose}
    >
      <div
        className="lg-modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        data-liquid-glass="modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg-modal-head">
          <h2 className="lg-modal-title">{title}</h2>
          <button
            type="button"
            aria-label={`关闭${title}`}
            className="lg-modal-close"
            onClick={onClose}
          >
            <IconX size={16} />
          </button>
        </div>
        <div className="lg-modal-body">{children}</div>
      </div>
    </div>
  );
}
