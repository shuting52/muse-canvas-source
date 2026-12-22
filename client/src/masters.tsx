// 电商大师 + 短剧大师 (2026-12-20, user pointed at 京东灵境
// 电商大师 and asked for its 电商大师 / 短剧大师 written into the
// canvas; the reference site is a JS app that serves no readable
// detail, so both masters are built to the functional spec the
// user confirmed, in our own wording, wired to real generation):
//
// 电商大师 — five modes on one product brief:
//   套图   composition steppers 营销/细节/卖点/场景/人物
//          (default 1/2/2/2/2 = 9 张， each adjustable, total
//          shown live), every image its own node + generation.
//   主图视频  script node + main-image video node, real enqueue.
//   主图优化  发散 / 稳定 / 混合 strategy, 1-4 optimized variants.
//   详情图   detail-page long image(s) at a chosen aspect.
//   白底图   white-background image with 主体占比 slider.
//   比例可选 everywhere; 案例一键同款 fills a case's composition /
//   mode / aspect / platform into the form (product stays the
//   user's own — cases carry layout recipes, not someone's goods).
//   Uploaded photos auto-recognize name + selling points (same
//   recognizeProductImage the 电商工坊 uses); name-only auto-drafts
//   points + appearance (draftCommerceByName), marked as draft.
//
// 短剧大师 — three starting points:
//   上传剧本  .txt/.md/.doc/.docx/.pdf, ≤10万字. txt/md are read
//          in-browser for the char count; every file is uploaded
//          to blob storage and attached to the Agent run, which
//          downloads and parses the full text itself (doc/pdf
//          included) — the panel never pretends to have read a
//          binary format it cannot parse.
//   生成剧本  one idea (+genre) → Agent writes the script first.
//   短剧出海  region + language + cultural adaptation, dialogue in
//          the target language.
//   28 styles, 16:9 / 9:16, 5/10/20/30 episodes, per-episode
//   0-1 / 1-2 / 2-3 minutes. Starts a real Agent run
//   (skillName 短剧大师, settings.studio.dramaMaster) that runs
//   the same studio pipeline: 大纲 → 三视图锁脸 → 分镜表 →
//   分镜图 → 镜头视频 → 配音 → 时间线 + 封面.

import { useRef, useState } from "react";
import { bytesToBase64, fileToBase64 } from "./standalone/client";
import { actionFields } from "./standalone/fields";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();
import {
  IconBolt,
  IconCart,
  IconCheck,
  IconClapper,
  IconMinus,
  IconPlus,
  IconUpload,
  IconX,
} from "./icons";
import {
  COMMERCE_ASPECT_OPTIONS,
  COMMERCE_REF_MAX,
  COMMERCE_REF_ROLE_META,
  type CommerceAspect,
  type CommerceRefImage,
  type CommerceRefRole,
} from "./powerTools";

/* ------------------------------------------------------------------ */
/* shared bits                                                         */
/* ------------------------------------------------------------------ */

const chip = (active: boolean) =>
  `min-h-9 rounded-full px-3 py-1.5 text-[13px] transition active:scale-[0.98] ${
    active
      ? "bg-white font-semibold text-black"
      : "border border-white/10 bg-white/5 text-[#d8d8de] hover:bg-white/10"
  }`;
const label = "mb-1.5 block text-[11px] text-[var(--dim)]";
const inputCls =
  "w-full rounded-2xl border border-white/8 bg-black/40 px-3.5 py-3 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-cyan-300/40";

function PanelShell({
  ariaLabel,
  icon,
  iconCls,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  ariaLabel: string;
  icon: React.ReactNode;
  iconCls: string;
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  return (
    <aside
      aria-label={ariaLabel}
      className="agent-panel-in glass-strong absolute right-0 top-0 z-40 flex h-full w-full flex-col border-l pb-safe sm:w-[460px]"
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-safe-offset-3">
        <span className={`grid h-8 w-8 place-items-center rounded-full ${iconCls}`}>{icon}</span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-tight">{title}</h2>
          <p className="truncate text-[11px] text-[var(--dim)]">{subtitle}</p>
        </div>
        <button
          type="button"
          aria-label={`关闭${title}面板`}
          onClick={onClose}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#c9c9d1] transition hover:bg-white/10 hover:text-white"
        >
          <IconX size={17} />
        </button>
      </div>
      <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
      <div className="border-t border-white/8 px-4 py-3">{footer}</div>
    </aside>
  );
}

function ModeTabs<T extends string>({
  ariaLabel,
  tabs,
  value,
  onChange,
}: {
  ariaLabel: string;
  tabs: Array<{ kind: T; label: string; hint: string }>;
  value: T;
  onChange: (kind: T) => void;
}) {
  return (
    <>
      <div
        className="grid gap-1 rounded-2xl bg-black/30 p-1"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0,1fr))` }}
        role="tablist"
        aria-label={ariaLabel}
      >
        {tabs.map((tab) => (
          <button
            key={tab.kind}
            type="button"
            role="tab"
            aria-selected={value === tab.kind}
            aria-label={`模式：${tab.label}`}
            onClick={() => onChange(tab.kind)}
            className={`min-h-10 whitespace-nowrap rounded-xl px-0.5 py-2 text-[12px] leading-tight transition ${
              value === tab.kind
                ? "bg-white font-semibold text-black"
                : "text-[#c9c9d1] hover:bg-white/5"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-[var(--dim)]">
        {tabs.find((t) => t.kind === value)?.hint}
      </p>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* 电商大师                                                             */
/* ------------------------------------------------------------------ */

export type EcommerceMasterMode = "suite" | "mainvideo" | "optimize" | "detail" | "white";
export type SuitePart = "marketing" | "detail" | "selling" | "scene" | "person";
export type OptimizeStrategy = "diverge" | "stable" | "mixed";

export const SUITE_PART_META: Array<{ key: SuitePart; label: string; hint: string }> = [
  { key: "marketing", label: "营销图", hint: "头图海报感，活动氛围+核心卖点大字" },
  { key: "detail", label: "细节图", hint: "材质/做工/接口特写" },
  { key: "selling", label: "卖点图", hint: "一条卖点一张，图解排版" },
  { key: "scene", label: "场景图", hint: "真实使用场景，氛围衬托" },
  { key: "person", label: "人物图", hint: "真人上身/手持展示" },
];

export type EcommerceMasterOptions = {
  mode: EcommerceMasterMode;
  productName: string;
  sellingPoints: string;
  platform: string;
  price: string;
  productDesc: string;
  aspect: CommerceAspect;
  suite: Record<SuitePart, number>;
  optimizeStrategy: OptimizeStrategy;
  optimizeCount: number;
  whiteRatio: number;
  videoDuration: number;
  autoDrafted: boolean;
};

const MASTER_MODES: Array<{ kind: EcommerceMasterMode; label: string; hint: string }> = [
  { kind: "suite", label: "套图", hint: "默认 9 张：营销1·细节2·卖点2·场景2·人物2，每类张数可调" },
  { kind: "mainvideo", label: "主图视频", hint: "主图位置的商品短视频：脚本 + 视频一起生成" },
  { kind: "optimize", label: "主图优化", hint: "在现有主图基础上优化：发散换版式 / 稳定微调 / 混合，1–4 张" },
  { kind: "detail", label: "详情图", hint: "详情页长图：头图→痛点→卖点图解→细节→规格→收尾" },
  { kind: "white", label: "白底图", hint: "纯白底上架图，主体占比可调" },
];

const OPTIMIZE_META: Array<{ kind: OptimizeStrategy; label: string; hint: string }> = [
  { kind: "diverge", label: "发散", hint: "大胆换构图/配色/场景，探索新版式" },
  { kind: "stable", label: "稳定", hint: "保留原构图，只修光影/清晰度/卖点层级" },
  { kind: "mixed", label: "混合", hint: "一半稳定微调、一半发散新版式" },
];

const MASTER_PLATFORMS = ["抖音", "小红书", "淘宝/天猫", "京东", "拼多多", "快手", "视频号"] as const;

// 案例一键同款： layout recipes only — composition / mode / aspect /
// platform / selling-point structure. The product itself always
// comes from the user's own photo or name.
type MasterCase = {
  name: string;
  desc: string;
  mode: EcommerceMasterMode;
  aspect: CommerceAspect;
  platform: string;
  suite: Record<SuitePart, number>;
  pointsTemplate: string;
};
const MASTER_CASES: MasterCase[] = [
  {
    name: "3C数码套图",
    desc: "营销1·细节3·卖点2·场景2·人物1，参数感排版",
    mode: "suite",
    aspect: "1:1",
    platform: "京东",
    suite: { marketing: 1, detail: 3, selling: 2, scene: 2, person: 1 },
    pointsTemplate: "核心参数一条\n接口/兼容一条\n续航/性能一条",
  },
  {
    name: "美妆护肤套图",
    desc: "营销1·细节1·卖点3·场景2·人物2，质感光影",
    mode: "suite",
    aspect: "3:4",
    platform: "小红书",
    suite: { marketing: 1, detail: 1, selling: 3, scene: 2, person: 2 },
    pointsTemplate: "质地肤感一条\n适用肤质一条\n使用方法一条",
  },
  {
    name: "服饰上身套图",
    desc: "营销1·细节2·卖点1·场景2·人物3，真人展示",
    mode: "suite",
    aspect: "3:4",
    platform: "淘宝/天猫",
    suite: { marketing: 1, detail: 2, selling: 1, scene: 2, person: 3 },
    pointsTemplate: "版型一条\n面料一条\n尺码建议一条",
  },
  {
    name: "食品详情长图",
    desc: "详情图模式，3:4 竖版分节排版",
    mode: "detail",
    aspect: "3:4",
    platform: "拼多多",
    suite: { marketing: 1, detail: 2, selling: 2, scene: 2, person: 2 },
    pointsTemplate: "口味一条\n原料一条\n净含量/规格一条",
  },
];

async function imageForRecognition(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) throw new Error("encode failed");
    return {
      dataBase64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
      mimeType: "image/jpeg",
    };
  } catch {
    const { dataBase64, mimeType } = await fileToBase64(file);
    return { dataBase64, mimeType };
  }
}

export function EcommerceMasterPanel({
  open,
  onClose,
  onRun,
  showToast,
}: {
  open: boolean;
  onClose: () => void;
  onRun: (refs: CommerceRefImage[], options: EcommerceMasterOptions) => Promise<void>;
  showToast: (msg: string) => void;
}) {
  const [mode, setMode] = useState<EcommerceMasterMode>("suite");
  const [refs, setRefs] = useState<CommerceRefImage[]>([]);
  const [productName, setProductName] = useState("");
  const [sellingPoints, setSellingPoints] = useState("");
  const [platform, setPlatform] = useState<string>("抖音");
  const [price, setPrice] = useState("");
  const [productDesc, setProductDesc] = useState("");
  const [aspect, setAspect] = useState<CommerceAspect>("1:1");
  const [suite, setSuite] = useState<Record<SuitePart, number>>({
    marketing: 1,
    detail: 2,
    selling: 2,
    scene: 2,
    person: 2,
  });
  const [optimizeStrategy, setOptimizeStrategy] = useState<OptimizeStrategy>("mixed");
  const [optimizeCount, setOptimizeCount] = useState(2);
  const [whiteRatio, setWhiteRatio] = useState(80);
  const [videoDuration, setVideoDuration] = useState(15);
  const [recognizing, setRecognizing] = useState(false);
  const [autoDrafted, setAutoDrafted] = useState(false);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const suiteTotal = SUITE_PART_META.reduce((sum, part) => sum + suite[part.key], 0);
  const taskCount =
    mode === "suite"
      ? suiteTotal + (refs.length === 0 ? 1 : 0)
      : mode === "mainvideo"
        ? 2 + (refs.length === 0 ? 1 : 0)
        : mode === "optimize"
          ? optimizeCount
          : 1 + (refs.length === 0 ? 1 : 0);

  const addFiles = (files: FileList | null) => {
    if (!files?.length) return;
    const images = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (!images.length) {
      setError("只能上传商品图片");
      return;
    }
    setError("");
    const firstNew = images[0];
    setRefs((cur) => {
      const room = COMMERCE_REF_MAX - cur.length;
      const added = images.slice(0, Math.max(0, room)).map((file, i) => ({
        file,
        role: (cur.length === 0 && i === 0 ? "main" : "detail") as CommerceRefRole,
      }));
      return [...cur, ...added];
    });
    // Auto-recognize from the first photo: fill name / points only
    // where the user has not typed anything yet.
    if (firstNew && refs.length === 0) {
      setRecognizing(true);
      void (async () => {
        try {
          const img = await imageForRecognition(firstNew);
          const res = await api.recognizeProductImage({ ...img, hintName: productName.trim() });
          if (res.productName) setProductName((cur) => cur.trim() || res.productName);
          if (res.sellingPoints.length) {
            setSellingPoints((cur) => cur.trim() || res.sellingPoints.join("\n"));
          }
          if (res.productName || res.sellingPoints.length) {
            showToast("已按参考图识别商品名和卖点，核对一下再生成");
          }
        } catch {
          // Recognition is a convenience; the form stays fully manual.
        } finally {
          setRecognizing(false);
        }
      })();
    }
  };

  const applyCase = (masterCase: MasterCase) => {
    setMode(masterCase.mode);
    setAspect(masterCase.aspect);
    setPlatform(masterCase.platform);
    setSuite(masterCase.suite);
    setSellingPoints((cur) => cur.trim() || masterCase.pointsTemplate);
    setError("");
    showToast(`已套用「${masterCase.name}」的构成和版式，换上你的商品图和卖点就能生成`);
  };

  const start = async () => {
    const name = productName.trim();
    if (!name && refs.length === 0) {
      setError("先上传商品图（会自动识别），或只写商品名称也行");
      return;
    }
    if (mode === "optimize" && refs.length === 0) {
      setError("主图优化要在现有主图上改，先上传一张主图");
      return;
    }
    if (mode === "suite" && suiteTotal === 0) {
      setError("套图至少选 1 张：把某一类张数加到 1 以上");
      return;
    }
    setError("");
    setRunning(true);
    try {
      let finalName = name;
      let finalPoints = sellingPoints.trim();
      let finalDesc = productDesc.trim();
      let drafted = autoDrafted;
      // Name-only (or points missing): auto-draft generic points +
      // appearance from the name, same as 电商工坊.
      if (finalName && (!finalPoints || (refs.length === 0 && !finalDesc))) {
        try {
          const res = await api.draftCommerceByName({
            productName: finalName,
            platform,
            hintDesc: finalDesc,
            hintPoints: finalPoints,
          });
          if (!finalPoints && res.sellingPoints.length) {
            finalPoints = res.sellingPoints.join("\n");
            setSellingPoints(finalPoints);
            drafted = true;
          }
          if (!finalDesc && res.appearanceDesc) {
            finalDesc = res.appearanceDesc;
            setProductDesc(finalDesc);
            drafted = true;
          }
          setAutoDrafted(drafted);
        } catch {
          // Drafting failed: fall through with what the user typed.
        }
      }
      if (!finalName) finalName = "商品";
      if (refs.length === 0 && !finalDesc) {
        setError("没有参考图时需要外观描述：写一句商品长什么样，或只写名称让我自动补全后再点一次");
        return;
      }
      await onRun(refs, {
        mode,
        productName: finalName,
        sellingPoints: finalPoints,
        platform,
        price: price.trim(),
        productDesc: finalDesc,
        aspect,
        suite,
        optimizeStrategy,
        optimizeCount,
        whiteRatio,
        videoDuration,
        autoDrafted: drafted,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "没启动起来，再试一次");
    } finally {
      setRunning(false);
    }
  };

  return (
    <PanelShell
      ariaLabel="电商大师面板"
      icon={<IconCart size={17} />}
      iconCls="bg-amber-400/15 text-amber-300"
      title="电商大师"
      subtitle="套图9张构成 · 主图视频 · 主图优化 · 详情图 · 白底图"
      onClose={onClose}
      footer={
        <>
          {error && <p className="mb-2 text-[13px] text-rose-300">{error}</p>}
          <button
            type="button"
            aria-label={`开始生成电商大师素材（共 ${taskCount} 个生成任务）`}
            disabled={running}
            onClick={() => void start()}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-amber-300 text-[15px] font-semibold text-black transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
          >
            <IconBolt size={17} />
            {running ? "正在建节点…" : `开始生成 · ${taskCount} 个任务`}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-[var(--dim)]">
            建好节点自动关面板并定位，生成好了自动填回节点
          </p>
        </>
      }
    >
      <ModeTabs ariaLabel="电商大师模式" tabs={MASTER_MODES} value={mode} onChange={setMode} />

      {/* 案例一键同款 */}
      <div className="mt-4">
        <span className={label}>案例一键同款（套构成和版式，商品换成你的）</span>
        <div className="grid grid-cols-2 gap-1.5">
          {MASTER_CASES.map((masterCase) => (
            <button
              key={masterCase.name}
              type="button"
              aria-label={`案例同款：${masterCase.name}`}
              onClick={() => applyCase(masterCase)}
              className="rounded-2xl border border-white/8 bg-white/4 px-3 py-2.5 text-left transition hover:bg-white/8 active:scale-[0.99]"
            >
              <span className="block text-[13px] font-medium">{masterCase.name}</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-[var(--dim)]">
                {masterCase.desc}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* reference photos */}
      <div className="mt-4">
        <span className={label}>
          商品参考图（多参，最多 {COMMERCE_REF_MAX} 张；没有图只写名称也能生成）
          {recognizing && <span className="text-cyan-300"> · 识别中…</span>}
        </span>
        <button
          type="button"
          aria-label="上传商品参考图"
          onClick={() => fileRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 bg-black/30 px-4 py-4 text-sm text-[#d8d8de] transition hover:bg-white/5"
        >
          <IconUpload size={16} />
          {refs.length ? `已选 ${refs.length} 张，点这里继续加` : "选择商品图（上传自动识别名称和卖点）"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          aria-label="选择商品参考图文件"
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {refs.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {refs.map((ref, i) => (
              <li
                key={`${ref.file.name}-${i}`}
                className="flex items-center gap-2 rounded-2xl bg-black/30 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate text-[13px]">{ref.file.name}</span>
                <div className="flex shrink-0 gap-1" role="group" aria-label={`第 ${i + 1} 张参考图角色`}>
                  {COMMERCE_REF_ROLE_META.map((role) => (
                    <button
                      key={role.key}
                      type="button"
                      aria-label={`设为${role.label}`}
                      aria-pressed={ref.role === role.key}
                      title={role.hint}
                      onClick={() =>
                        setRefs((cur) =>
                          cur.map((r, j) => (j === i ? { ...r, role: role.key } : r)),
                        )
                      }
                      className={`min-h-8 rounded-full px-2.5 py-1 text-[12px] transition ${
                        ref.role === role.key
                          ? "bg-amber-300 font-semibold text-black"
                          : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                      }`}
                    >
                      {role.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  aria-label={`移除参考图 ${ref.file.name}`}
                  onClick={() => setRefs((cur) => cur.filter((_, j) => j !== i))}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#c9c9d1] hover:bg-white/10 hover:text-white"
                >
                  <IconX size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* product brief */}
      <div className="mt-4 space-y-3">
        <div>
          <span className={label}>商品名称</span>
          <input
            aria-label="商品名称"
            {...FIELDS.draftCommerceByName.productName}
            value={productName}
            placeholder="比如：65W氮化镓快充充电头（只写名称，卖点自动补全）"
            onChange={(e) => setProductName(e.target.value)}
            className={inputCls}
          />
        </div>
        <div>
          <span className={label}>核心卖点（每行一条）</span>
          <textarea
            aria-label="核心卖点"
            {...FIELDS.draftCommerceByName.hintPoints}
            value={sellingPoints}
            rows={3}
            placeholder={"比如：\n65W快充，30分钟充大半\n小巧便携，出差不占地"}
            onChange={(e) => setSellingPoints(e.target.value)}
            className={`${inputCls} resize-none`}
          />
        </div>
        <div>
          <span className={label}>外观描述（无图时按这个定版生成；有图可补充）</span>
          <textarea
            aria-label="商品外观描述"
            {...FIELDS.draftCommerceByName.hintDesc}
            value={productDesc}
            rows={2}
            placeholder="比如：白色方块小充电头，圆角，顶部两个Type-C口，正面小字Logo"
            onChange={(e) => setProductDesc(e.target.value)}
            className={`${inputCls} resize-none`}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className={label}>主推平台</span>
            <div className="flex flex-wrap gap-1.5">
              {MASTER_PLATFORMS.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-label={`平台：${p}`}
                  aria-pressed={platform === p}
                  onClick={() => setPlatform(p)}
                  className={chip(platform === p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className={label}>到手价（元，可空）</span>
            <input
              aria-label="到手价"
              value={price}
              inputMode="decimal"
              placeholder="比如 49.9"
              onChange={(e) => setPrice(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>
        <div>
          <span className={label}>比例（尺寸自己选）</span>
          <div className="flex flex-wrap gap-1.5">
            {COMMERCE_ASPECT_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-label={`比例 ${option}`}
                aria-pressed={aspect === option}
                onClick={() => setAspect(option)}
                className={chip(aspect === option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* per-mode settings */}
      {mode === "suite" && (
        <div className="mt-5">
          <span className={label}>
            套图构成：共 <span className="text-sm font-semibold text-white">{suiteTotal} 张</span>
            （默认 9 张构成，每类可调 0–6 张）
          </span>
          <ul className="space-y-1.5">
            {SUITE_PART_META.map((part) => (
              <li
                key={part.key}
                className="flex items-center gap-2 rounded-2xl bg-black/30 px-3 py-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{part.label}</span>
                  <span className="block truncate text-[11px] text-[var(--dim)]">{part.hint}</span>
                </span>
                <button
                  type="button"
                  aria-label={`${part.label}减一张`}
                  disabled={suite[part.key] <= 0}
                  onClick={() =>
                    setSuite((cur) => ({ ...cur, [part.key]: Math.max(0, cur[part.key] - 1) }))
                  }
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/6 transition hover:bg-white/10 disabled:opacity-35"
                >
                  <IconMinus size={15} />
                </button>
                <span className="w-10 shrink-0 text-center text-sm font-semibold">
                  {suite[part.key]} 张
                </span>
                <button
                  type="button"
                  aria-label={`${part.label}加一张`}
                  disabled={suite[part.key] >= 6}
                  onClick={() =>
                    setSuite((cur) => ({ ...cur, [part.key]: Math.min(6, cur[part.key] + 1) }))
                  }
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/6 transition hover:bg-white/10 disabled:opacity-35"
                >
                  <IconPlus size={15} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {mode === "mainvideo" && (
        <div className="mt-5">
          <span className={label}>主图视频时长</span>
          <div className="flex flex-wrap gap-1.5">
            {[10, 15, 30].map((seconds) => (
              <button
                key={seconds}
                type="button"
                aria-label={`主图视频 ${seconds} 秒`}
                aria-pressed={videoDuration === seconds}
                onClick={() => setVideoDuration(seconds)}
                className={chip(videoDuration === seconds)}
              >
                {seconds} 秒
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[11px] text-[var(--dim)]">
            先出分镜脚本再生成视频，商品外观多参锁定，比例按上面选的
          </p>
        </div>
      )}

      {mode === "optimize" && (
        <div className="mt-5 space-y-4">
          <div>
            <span className={label}>优化策略</span>
            <div className="flex flex-wrap gap-1.5">
              {OPTIMIZE_META.map((meta) => (
                <button
                  key={meta.kind}
                  type="button"
                  aria-label={`优化策略：${meta.label}`}
                  aria-pressed={optimizeStrategy === meta.kind}
                  onClick={() => setOptimizeStrategy(meta.kind)}
                  className={chip(optimizeStrategy === meta.kind)}
                >
                  {meta.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--dim)]">
              {OPTIMIZE_META.find((m) => m.kind === optimizeStrategy)?.hint}
            </p>
          </div>
          <div>
            <span className={label}>优化张数（1–4 张）</span>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4].map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-label={`优化 ${count} 张`}
                  aria-pressed={optimizeCount === count}
                  onClick={() => setOptimizeCount(count)}
                  className={chip(optimizeCount === count)}
                >
                  {count} 张
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {mode === "white" && (
        <div className="mt-5">
          <span className={label}>
            主体占比：<span className="text-sm font-semibold text-white">{whiteRatio}%</span>
            （商品占画面比例，平台白底图常用 80%）
          </span>
          <input
            type="range"
            min={50}
            max={95}
            step={5}
            value={whiteRatio}
            aria-label="白底图主体占比"
            onChange={(e) => setWhiteRatio(Number(e.target.value))}
            className="w-full accent-amber-300"
          />
          <div className="flex justify-between text-[11px] text-[var(--dim)]">
            <span>50% 留白多</span>
            <span>95% 撑满画面</span>
          </div>
        </div>
      )}
    </PanelShell>
  );
}

/* ------------------------------------------------------------------ */
/* 短剧大师                                                             */
/* ------------------------------------------------------------------ */

export type DramaMasterSource = "upload" | "generate" | "overseas";

// 28 styles.
export const DRAMA_MASTER_STYLES = [
  "真人写实", "电影感", "3D动画", "2D漫剧", "国风古装", "现代都市",
  "赛博朋克", "悬疑暗黑", "甜宠清新", "年代复古", "民国风", "仙侠玄幻",
  "科幻未来", "乡村田园", "职场精英", "校园青春", "家庭温情", "搞笑夸张",
  "动作武侠", "恐怖惊悚", "韩剧氛围", "日系清新", "欧美写实", "东南亚风情",
  "中东风情", "拉美热烈", "港风复古", "水墨国潮",
] as const;

const DRAMA_SOURCES: Array<{ kind: DramaMasterSource; label: string; hint: string }> = [
  { kind: "upload", label: "上传剧本", hint: "txt / md / doc / docx / pdf，≤10万字，Agent 下载原文拆解改编" },
  { kind: "generate", label: "生成剧本", hint: "一句话想法，Agent 先写剧本再走全流水线成片" },
  { kind: "overseas", label: "短剧出海", hint: "选地域和语言，台词本地化、文化梗适配目标市场" },
];

const OVERSEAS_REGIONS: Array<{ region: string; languages: string[]; note: string }> = [
  { region: "北美", languages: ["英语"], note: "美式家庭/职场语境，台词口语化" },
  { region: "东南亚", languages: ["泰语", "印尼语", "越南语", "英语"], note: "家庭伦理与逆袭题材受欢迎" },
  { region: "中东", languages: ["阿拉伯语", "英语"], note: "注意宗教与着装习俗，画面避开敏感元素" },
  { region: "拉美", languages: ["西班牙语", "葡萄牙语"], note: "情感浓烈、家族冲突放大" },
  { region: "欧洲", languages: ["英语", "西班牙语", "法语", "德语"], note: "节奏克制，悬疑/职场向" },
  { region: "日韩", languages: ["日语", "韩语"], note: "细腻情感，礼貌用语分寸" },
];

const EPISODE_OPTIONS = [5, 10, 20, 30] as const;
const DURATION_BANDS = [
  { band: "0-1分钟", seconds: 60 },
  { band: "1-2分钟", seconds: 120 },
  { band: "2-3分钟", seconds: 180 },
] as const;
const MAX_SCRIPT_CHARS = 100_000;
// 热门题材快捷选择（与短剧工作室 44 个题材库保持一致）
const MASTER_GENRES = [
  "重生", "逆袭", "霸总", "甜宠", "悬疑", "复仇", "穿书", "系统",
  "年代", "古风", "宫斗", "宅斗", "修仙", "先婚后爱", "真假千金", "萌宝",
  "战神", "神医", "无限流", "末世", "校园", "民国", "娱乐圈", "豪门",
  "都市", "穿越", "赘婿", "婆媳", "创业", "农村致富", "军旅", "警匪",
  "武侠", "仙侠", "闪婚", "团宠", "马甲", "读心", "怪谈", "治愈",
  "美食", "医疗", "非遗", "赶海", "种田", "直播带货",
];

export function DramaMasterPanel({
  canvasId,
  open,
  onClose,
  onStarted,
  showToast,
}: {
  canvasId: string;
  open: boolean;
  onClose: () => void;
  onStarted: (sessionId: string) => void;
  showToast: (msg: string) => void;
}) {
  const [source, setSource] = useState<DramaMasterSource>("generate");
  const [idea, setIdea] = useState("");
  const [genre, setGenre] = useState("");
  const [scriptFile, setScriptFile] = useState<File | null>(null);
  const [scriptChars, setScriptChars] = useState<number | null>(null);
  const [region, setRegion] = useState("北美");
  const [language, setLanguage] = useState("英语");
  const [style, setStyle] = useState<string>("真人写实");
  const [aspect, setAspect] = useState<"16:9" | "9:16">("9:16");
  const [episodes, setEpisodes] = useState<number>(10);
  const [durationBand, setDurationBand] = useState<(typeof DURATION_BANDS)[number]>(DURATION_BANDS[0]);
  const [mode, setMode] = useState<"fullauto" | "auto" | "confirm">("fullauto");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const regionMeta = OVERSEAS_REGIONS.find((r) => r.region === region) ?? OVERSEAS_REGIONS[0];

  const pickScript = async (file: File) => {
    if (!/\.(txt|md|doc|docx|pdf)$/i.test(file.name)) {
      setError("只能上传 .txt / .md / .doc / .docx / .pdf 剧本文件");
      return;
    }
    if (file.size > 18 * 1024 * 1024) {
      setError(`「${file.name}」超过 18MB，存不进空间，换个小一点的文件`);
      return;
    }
    setError("");
    setScriptFile(file);
    setScriptChars(null);
    if (/\.(txt|md)$/i.test(file.name)) {
      try {
        const text = await file.text();
        setScriptChars(text.length);
        if (text.length > MAX_SCRIPT_CHARS) {
          setError(
            `剧本共 ${text.length} 字，超过 10 万字上限：Agent 只会取前 10 万字拆解，后面的集数请分批上传`,
          );
        }
      } catch {
        setScriptChars(null);
      }
    }
  };

  const start = async () => {
    if (source === "upload" && !scriptFile) {
      setError("先上传剧本文件（txt/md/doc/docx/pdf，≤10万字）");
      return;
    }
    if (source !== "upload" && !idea.trim()) {
      setError(
        source === "generate"
          ? "先写一句话想法，比如「被退婚的女主重生后逆袭成总裁」"
          : "先写出海短剧的想法或梗概，Agent 按目标地域语言写剧本",
      );
      return;
    }
    setError("");
    setSending(true);
    try {
      const attachments: Array<{ name: string; type: string; url: string; nodeId: null }> = [];
      let sourceBody = "";
      if (source === "upload" && scriptFile) {
        const { dataBase64, mimeType } = await fileToBase64(scriptFile);
        const uploaded = await api.uploadMedia({
          dataBase64,
          mimeType: mimeType || "application/octet-stream",
          filename: scriptFile.name,
        });
        attachments.push({
          name: scriptFile.name,
          type: mimeType || "application/octet-stream",
          url: uploaded.url,
          nodeId: null,
        });
        sourceBody = [
          `上传剧本文件「${scriptFile.name}」已作为附件传入（下载地址见附件清单）。先把文件下载下来解析全文（txt/md 直接读，doc/docx/pdf 用工具提取文本），剧本上限 10 万字${scriptChars !== null ? `，本文件约 ${scriptChars} 字` : ""}，超过就取前 10 万字并在汇报里说明。`,
          `按原文核心剧情与人物拆解改编成 ${episodes} 集短剧，不要整段照抄原文进节点；解析不到文本就在汇报里如实说明，不要编造剧情。`,
        ].join("\n");
      } else if (source === "generate") {
        sourceBody = `生成剧本：一句话想法「${idea.trim()}」${genre.trim() ? `，题材 ${genre.trim()}` : ""}。先把剧本写出来（故事梗概与人物关系 + ${episodes} 集分集大纲，每集冲突与集尾钩子），再走资产/分镜/生成全流水线。`;
      } else {
        sourceBody = [
          `短剧出海：目标地域 ${region}，台词语言 ${language}。想法/梗概「${idea.trim()}」${genre.trim() ? `，题材 ${genre.trim()}` : ""}。`,
          `先按 ${region} 市场写剧本（${regionMeta?.note ?? ""}）：人物姓名、场景、文化梗、价值观冲突都本地化，不要把中文剧本直译；台词全部用${language}，画面避免中文招牌文字，字幕文案也用${language}。`,
        ].join("\n");
      }
      const content = [
        `/短剧大师`,
        sourceBody,
        ``,
        `短剧大师设置：${episodes} 集 · 每集 ${durationBand.band}（约 ${durationBand.seconds} 秒）· 风格 ${style} · 画幅 ${aspect}${source === "overseas" ? ` · 出海 ${region}/${language}` : " · 国内市场"}`,
        `额度保护：第 1 集完整做（三视图/场景资产+分镜表+分镜图+镜头视频+配音+时间线+封面），其余 ${episodes - 1} 集先建大纲与分镜结构，说「继续做第N集」续跑。`,
      ].join("\n");
      const res = await api.sendAgentMessage({
        canvasId,
        sessionId: null,
        content,
        skillName: "短剧大师",
        skillTemplate: "",
        settings: {
          mode,
          mediaKind: "video",
          model: "智能模型",
          aspect,
          resolution: "720P",
          duration: 10,
          style,
          count: 1,
          studio: {
            sourceKind: source === "upload" ? "upload" : source === "generate" ? "generate" : "overseas",
            episodes,
            genres: genre.trim() ? [genre.trim()] : [],
            market: source === "overseas" ? "overseas" : "domestic",
            episodeDuration: durationBand.seconds,
            dramaMaster: true,
            region: source === "overseas" ? region : "",
            language: source === "overseas" ? language : "中文",
            durationBand: durationBand.band,
          },
        },
        attachments,
        references: [],
      });
      if (!res.spawned) {
        setError("Agent 没能启动，在 Agent 面板里点「重试发送」再试一次");
        onStarted(res.sessionId);
        return;
      }
      showToast("短剧大师已开工，Agent 正在画布上搭流水线");
      onStarted(res.sessionId);
    } catch (e) {
      setError(e instanceof Error ? `发送失败：${e.message}` : "发送失败，再试一次");
    } finally {
      setSending(false);
    }
  };

  return (
    <PanelShell
      ariaLabel="短剧大师面板"
      icon={<IconClapper size={17} />}
      iconCls="bg-rose-400/15 text-rose-300"
      title="短剧大师"
      subtitle="上传剧本 / 生成剧本 / 短剧出海 · 28风格 · 5–30集"
      onClose={onClose}
      footer={
        <>
          {error && <p className="mb-2 text-[13px] text-rose-300">{error}</p>}
          <button
            type="button"
            aria-label="开始创作短剧大师"
            disabled={sending}
            onClick={() => void start()}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-rose-300 text-[15px] font-semibold text-black transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50"
          >
            <IconBolt size={17} />
            {sending ? "正在启动 Agent…" : `开始创作 · ${episodes} 集`}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-[var(--dim)]">
            第 1 集全链路生成，其余集建好结构，说「继续做第N集」续跑
          </p>
        </>
      }
    >
      <ModeTabs ariaLabel="短剧大师起点" tabs={DRAMA_SOURCES} value={source} onChange={setSource} />

      <div className="mt-3">
        {source === "upload" && (
          <div>
            <button
              type="button"
              aria-label="上传剧本文件（txt、md、doc、docx 或 pdf）"
              onClick={() => fileRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 bg-black/30 px-4 py-5 text-sm text-[#d8d8de] transition hover:bg-white/5"
            >
              <IconUpload size={16} />
              {scriptFile ? `已选「${scriptFile.name}」，点这里换一个` : "选择剧本文件（≤10万字）"}
            </button>
            {scriptFile && (
              <p className="mt-1.5 text-[11px] text-[var(--dim)]">
                {scriptChars !== null
                  ? `共 ${scriptChars} 字${scriptChars > MAX_SCRIPT_CHARS ? "（超过 10 万字，取前 10 万字拆解）" : ""}`
                  : "doc/pdf 由 Agent 下载后提取全文拆解，上限 10 万字"}
              </p>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.doc,.docx,.pdf,text/plain,text/markdown,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              aria-label="选择剧本文件"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void pickScript(file);
                e.target.value = "";
              }}
            />
          </div>
        )}
        {source !== "upload" && (
          <div className="space-y-2.5">
            <textarea
              aria-label={source === "generate" ? "一句话想法" : "出海短剧想法或梗概"}
              value={idea}
              rows={3}
              placeholder={
                source === "generate"
                  ? "比如：被退婚的女主重生回三年前，靠先知一步步逆袭成集团总裁，前夫跪求复合…"
                  : "比如：华人女孩在纽约被豪门认亲，假千金处处刁难，她靠厨艺逆袭…"
              }
              onChange={(e) => setIdea(e.target.value)}
              className={`${inputCls} resize-none`}
            />
            <input
              aria-label="题材（可空，可自定义输入）"
              value={genre}
              placeholder="题材（可空）：点下面题材添加，或自己输入自定义题材，如 海岛民宿创业"
              onChange={(e) => setGenre(e.target.value)}
              className={inputCls}
            />
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5" aria-label="热门题材快捷选择">
              {MASTER_GENRES.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-label={`题材：${item}`}
                  aria-pressed={genre.split(/[\s/、，,]+/).includes(item)}
                  onClick={() =>
                    setGenre((cur) => {
                      const list = cur.split(/[\s/、，,]+/).map((s) => s.trim()).filter(Boolean);
                      return list.includes(item)
                        ? list.filter((g) => g !== item).join(" / ")
                        : [...list, item].slice(0, 6).join(" / ");
                    })
                  }
                  className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3 text-xs transition ${chip(
                    genre.split(/[\s/、，,]+/).includes(item),
                  )}`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}
        {source === "overseas" && (
          <div className="mt-3 space-y-3">
            <div>
              <span className={label}>目标地域</span>
              <div className="flex flex-wrap gap-1.5">
                {OVERSEAS_REGIONS.map((item) => (
                  <button
                    key={item.region}
                    type="button"
                    aria-label={`地域：${item.region}`}
                    aria-pressed={region === item.region}
                    onClick={() => {
                      setRegion(item.region);
                      setLanguage(item.languages[0] ?? "英语");
                    }}
                    className={chip(region === item.region)}
                  >
                    {item.region}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--dim)]">{regionMeta?.note}</p>
            </div>
            <div>
              <span className={label}>台词语言</span>
              <div className="flex flex-wrap gap-1.5">
                {(regionMeta?.languages ?? ["英语"]).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    aria-label={`语言：${lang}`}
                    aria-pressed={language === lang}
                    onClick={() => setLanguage(lang)}
                    className={chip(language === lang)}
                  >
                    {lang}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <span className={label}>
            风格（28 种）：<span className="text-sm font-semibold text-white">{style}</span>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {DRAMA_MASTER_STYLES.map((item) => (
              <button
                key={item}
                type="button"
                aria-label={`风格：${item}`}
                aria-pressed={style === item}
                onClick={() => setStyle(item)}
                className={chip(style === item)}
              >
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={label}>画幅比例</span>
            <div className="flex gap-1.5">
              {(["9:16", "16:9"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-label={`画幅 ${option}${option === "9:16" ? "（竖屏）" : "（横屏）"}`}
                  aria-pressed={aspect === option}
                  onClick={() => setAspect(option)}
                  className={chip(aspect === option)}
                >
                  {option}
                  {option === "9:16" ? " 竖屏" : " 横屏"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className={label}>执行模式</span>
            <div className="flex gap-1.5">
              {(
                [
                  { kind: "fullauto", label: "全自动" },
                  { kind: "auto", label: "自动" },
                  { kind: "confirm", label: "确认" },
                ] as const
              ).map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  aria-label={`执行模式：${item.label}`}
                  aria-pressed={mode === item.kind}
                  onClick={() => setMode(item.kind)}
                  className={chip(mode === item.kind)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div>
          <span className={label}>集数</span>
          <div className="flex flex-wrap gap-1.5">
            {EPISODE_OPTIONS.map((count) => (
              <button
                key={count}
                type="button"
                aria-label={`${count} 集`}
                aria-pressed={episodes === count}
                onClick={() => setEpisodes(count)}
                className={chip(episodes === count)}
              >
                {count} 集
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className={label}>每集时长</span>
          <div className="flex flex-wrap gap-1.5">
            {DURATION_BANDS.map((item) => (
              <button
                key={item.band}
                type="button"
                aria-label={`每集 ${item.band}`}
                aria-pressed={durationBand.band === item.band}
                onClick={() => setDurationBand(item)}
                className={chip(durationBand.band === item.band)}
              >
                {item.band}
              </button>
            ))}
          </div>
        </div>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--dim)]">
          <span className="mt-0.5 shrink-0 text-rose-300">
            <IconCheck size={12} />
          </span>
          流水线：剧本大纲 → 角色三视图锁脸/场景/道具 → 分镜表 → 逐镜分镜图（按三视图生成）→
          镜头视频 → 配音 → 时间线成片 + 封面
        </p>
      </div>
    </PanelShell>
  );
}
