// Collapsible 「粘贴 Cookie / Token 绑定」 panel.
//
// Fallback for when the in-app Muse.ai WebView login still hits a server
// block: the user signs in with a normal browser, copies their muse.ai
// Cookie-Editor JSON / raw Cookie header / Bearer token, pastes it here and
// taps 「验证并绑定」. The native bridge writes the credentials and this panel
// immediately probes POST /s/.../actions + GET /api/me — the UI only reports
// 「已连接」 after Muse's own server accepts the credentials.
import { useEffect, useState } from "react";
import {
  DEFAULT_MUSE_SPACE_SLUG,
  getMuseSpaceSlug,
  saveAndTestMuseSpaceSlug,
  subscribeMuseSpaceSlug,
} from "./standalone/museClient";
import { useMuseAuth } from "./useMuseAuth";

type Tone = "info" | "ok" | "warn" | "err";

const TONE_CLASS: Record<Tone, string> = {
  info: "border-cyan-300/25 bg-cyan-300/10 text-cyan-100",
  ok: "border-emerald-300/30 bg-emerald-400/10 text-emerald-100",
  warn: "border-amber-300/30 bg-amber-300/10 text-amber-100",
  err: "border-rose-300/30 bg-rose-400/10 text-rose-100",
};

export function MuseCredentialImport({
  defaultOpen = false,
  className = "",
}: {
  defaultOpen?: boolean;
  className?: string;
}) {
  const { muse, importCredentials, importing } = useMuseAuth();
  const [open, setOpen] = useState(defaultOpen);
  const [raw, setRaw] = useState("");
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<Tone>("info");
  const [spaceSlug, setSpaceSlug] = useState(() => muse.spaceSlug || getMuseSpaceSlug());
  const [spaceOpen, setSpaceOpen] = useState(false);
  const [spaceInput, setSpaceInput] = useState(() => getMuseSpaceSlug());
  const [spaceBusy, setSpaceBusy] = useState(false);
  const [spaceMessage, setSpaceMessage] = useState("");
  const [spaceTone, setSpaceTone] = useState<Tone>("info");
  // Keep the displayed slug in sync with localStorage / native pref changes.
  useEffect(() => {
    setSpaceSlug(muse.spaceSlug || getMuseSpaceSlug());
  }, [muse.spaceSlug, muse.loggedIn, muse.spaceAccess]);
  useEffect(() => {
    return subscribeMuseSpaceSlug(() => setSpaceSlug(getMuseSpaceSlug()));
  }, []);

  const testSpace = async (value: string) => {
    setSpaceBusy(true);
    setSpaceMessage("");
    try {
      const res = await saveAndTestMuseSpaceSlug(value);
      setSpaceSlug(getMuseSpaceSlug());
      if (res.slug) setSpaceInput(res.slug);
      setSpaceTone(res.tone);
      setSpaceMessage(res.message);
    } catch (e) {
      setSpaceTone("err");
      setSpaceMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setSpaceBusy(false);
    }
  };

  const show = (text: string, nextTone: Tone) => {
    setMessage(text);
    setTone(nextTone);
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setRaw(text);
        show("已从剪贴板读取，点「验证并绑定」让 Muse 服务器确认。", "info");
      } else {
        show("剪贴板里没有文本，请先在浏览器复制 Cookie / Token。", "warn");
      }
    } catch {
      show("浏览器不允许读取剪贴板，请长按输入框手动粘贴。", "warn");
    }
  };

  const submit = async () => {
    if (importing) return;
    const text = raw.trim();
    if (!text) {
      show("先粘贴 Cookie、Cookie-Editor JSON 或 Bearer Token。", "warn");
      return;
    }
    show("正在写入凭证并向 Muse 服务器验证…", "info");
    const res = await importCredentials(text);
    if (!res.ok) {
      show(res.error ?? "无法识别凭证格式", "err");
      return;
    }
    const kindLabel =
      res.kind === "bearer-token"
        ? "Bearer Token"
        : res.kind === "cookie-json"
          ? `Cookie-Editor JSON × ${res.count}`
          : `Cookie × ${res.count}`;
    const st = res.status;
    const activeSlug = st?.spaceSlug || getMuseSpaceSlug();
    if (st?.loggedIn && st.spaceAccess) {
      show(
        `验证成功（${kindLabel}）：已连接 Muse 空间「${activeSlug}」，可以直接开始生成。`,
        "ok",
      );
      setRaw("");
    } else if (st?.loggedIn) {
      // st.note already starts with 「已登录 Muse.ai，但…」 when applicable —
      // display it as-is so 「已登录 Muse.ai」 never repeats.
      const detail = (st.note ?? `已登录 Muse.ai，但当前账号无法访问空间「${activeSlug}」`).trim();
      show(
        `验证成功（${kindLabel}）：${detail} 可在下方「更换空间地址」填入你自己的 Muse 空间链接。`,
        "warn",
      );
      setRaw("");
    } else {
      show(
        `已写入 ${kindLabel}，但 Muse 服务器未验证通过：${st?.note ?? "请确认粘贴的是未过期的 muse.ai 登录凭证"}`,
        "err",
      );
    }
  };

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] leading-relaxed text-[var(--dim)]">
        <span>
          当前空间：<code className="text-cyan-200">{spaceSlug}</code>
        </span>
        <button
          type="button"
          aria-label="更换 Muse 空间地址"
          aria-expanded={spaceOpen}
          onClick={() => {
            setSpaceOpen((v) => !v);
            setSpaceInput(getMuseSpaceSlug());
            setSpaceMessage("");
          }}
          className="text-cyan-200 underline underline-offset-2"
        >
          {spaceOpen ? "收起空间地址" : "更换空间地址"}
        </button>
      </div>
      {spaceOpen && (
        <div className="mt-2 rounded-2xl border border-white/10 bg-black/25 p-3">
          <p className="text-[11px] leading-relaxed text-[var(--dim)]">
            填你自己的 Muse 空间链接或 slug（例如 <code>https://muse.ai/s/my-canvas</code> 或{" "}
            <code>my-canvas</code>），保存后会立即检测该空间。
          </p>
          <input
            aria-label="更换 Muse 空间地址或 Slug 输入框"
            value={spaceInput}
            onChange={(e) => {
              setSpaceInput(e.target.value);
              if (spaceMessage) setSpaceMessage("");
            }}
            placeholder={`my-canvas 或 https://muse.ai/s/my-canvas（默认 ${DEFAULT_MUSE_SPACE_SLUG}）`}
            autoComplete="off"
            spellCheck={false}
            className="mt-2 min-h-10 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-[12px] text-white outline-none placeholder:text-white/25 focus:border-cyan-300"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="保存并检测新的 Muse 空间地址"
              disabled={spaceBusy}
              onClick={() => void testSpace(spaceInput)}
              className="min-h-9 rounded-full bg-cyan-300 px-4 text-xs font-bold text-black disabled:opacity-60"
            >
              {spaceBusy ? "检测中…" : "保存并检测"}
            </button>
          </div>
          {spaceMessage && (
            <p
              role="status"
              className={`mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed ${
                TONE_CLASS[spaceTone]
              }`}
            >
              {spaceMessage}
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        aria-expanded={open}
        aria-label="粘贴 Cookie / Token 绑定"
        onClick={() => setOpen((v) => !v)}
        className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3.5 text-xs font-semibold text-[#dbe6fa] transition active:scale-[0.98]"
      >
        <span aria-hidden="true" className="text-[10px]">{open ? "▾" : "▸"}</span>
        粘贴 Cookie / Token 绑定
      </button>
      {open && (
        <div className="mt-3 rounded-2xl border border-white/10 bg-black/25 p-3">
          <p className="text-[11px] leading-relaxed text-[var(--dim)]">
            在手机或电脑的普通浏览器里登录 muse.ai 后，用 Cookie-Editor 复制全部 Cookie
            的 JSON（推荐），或复制请求头里的 <code>Cookie: …</code> / <code>Authorization: Bearer …</code>。
            凭证只保存在本机；点「验证并绑定」后会立刻请求 Muse 的
            <code> /actions </code>与<code> /api/me </code>，服务器认可才会显示已连接。
          </p>
          <textarea
            aria-label="Cookie 或 Token 输入框"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              if (message) setMessage("");
            }}
            placeholder={`粘贴示例：\n[{"name":"session","value":"...","domain":".muse.ai"}]\n或：Cookie: a=1; b=2\n或：Bearer eyJhbGciOi...`}
            rows={4}
            spellCheck={false}
            autoComplete="off"
            className="mt-2 w-full resize-y rounded-xl border border-white/15 bg-black/40 px-3 py-2.5 font-mono text-[12px] leading-relaxed text-white outline-none placeholder:text-white/25 focus:border-cyan-300"
          />
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="从剪贴板粘贴凭证"
              disabled={importing}
              onClick={() => void pasteFromClipboard()}
              className="min-h-9 rounded-full border border-white/15 px-3.5 text-xs font-semibold text-white/80 disabled:opacity-50"
            >
              从剪贴板粘贴
            </button>
            <button
              type="button"
              aria-label="验证并绑定 Muse 凭证"
              disabled={importing}
              onClick={() => void submit()}
              className="min-h-9 rounded-full bg-cyan-300 px-4 text-xs font-bold text-black disabled:opacity-60"
            >
              {importing ? "验证中…" : "验证并绑定"}
            </button>
            <button
              type="button"
              aria-label="清空粘贴内容"
              disabled={importing || !raw}
              onClick={() => {
                setRaw("");
                setMessage("");
              }}
              className="min-h-9 rounded-full px-2.5 text-xs text-white/50 disabled:opacity-30"
            >
              清空
            </button>
          </div>
          {message && (
            <p
              role="status"
              className={`mt-2.5 rounded-xl border px-3 py-2 text-xs leading-relaxed ${TONE_CLASS[tone]}`}
            >
              {message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
