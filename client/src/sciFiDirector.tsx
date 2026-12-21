// 科幻导演台 — 新增文件（2026-12-21 移植 cinematic-sci-fi-director）。
// 核心是 Agent 全自动：面板是启动/状态面，执行走画布已有
// sendAgentMessage mode=fullauto + 技能模板（见 sciFiDirectorCore），
// 五道门禁在面板勾选后才放行对应阶段；本地落节点作确定性兜底。
// 挂载：main.tsx 新增 import + <SciFiDirectorLauncher /> 两行。
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import {
  DIRECTOR_IDLE, directorActive, pollDirectorAgent, startDirectorAgent,
  type DirectorRunState,
} from "./directorAgent";
import {
  SCIFI_AGENT_TEMPLATE, SCIFI_BUDGET_TIERS, SCIFI_DELIVERY, SCIFI_FILMS,
  SCIFI_GATES, SCIFI_MASTER_IMAGE, SCIFI_MASTER_VIDEO, SCIFI_NEGATIVE,
  SCIFI_QC, SCIFI_STAGES, type SciFiFilm,
} from "./sciFiDirectorCore";

type CanvasSummary = { id: string; title: string; nodeCount: number };

export function SciFiDirectorLauncher() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          position: "fixed", right: 16,
          bottom: "calc(72px + env(safe-area-inset-bottom))",
          zIndex: 9990, minHeight: 44, padding: "10px 18px",
          borderRadius: 999, border: "1px solid rgba(255,255,255,.25)",
          background: "#0e7490", color: "#fff", fontSize: 14, fontWeight: 700,
          boxShadow: "0 8px 28px rgba(0,0,0,.45)", cursor: "pointer",
        }}
      >
        科幻导演台
      </button>
      {open && <SciFiPanel onClose={() => setOpen(false)} />}
    </>
  );
}

function filmBrief(f: SciFiFilm): string {
  return [
    `${f.key}《${f.title}》${f.english}（${f.refStatus}）主题：${f.theme}`,
    `角色：${f.character} 环境：${f.environment} 色彩：${f.palette}`,
    `结尾字幕：${f.ending} 音乐：${f.music}`,
    `基准图：${f.refs.map((r) => `${r.id} ${r.prompt}`).join("；")}`,
    `分镜：${f.shots.map((s) => `${s.id} ${s.time} ${s.scene}（${s.camera}）图:${s.imagePrompt} 影:${s.videoPrompt}`).join("；")}`,
  ].join("\n");
}

function SciFiPanel({ onClose }: { onClose: () => void }) {
  const [canvases, setCanvases] = useState<CanvasSummary[]>([]);
  const [canvasId, setCanvasId] = useState("");
  const [scope, setScope] = useState("ALL");
  const [theme, setTheme] = useState("");
  const [gates, setGates] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem("scifi-director:gates") || "{}") as Record<string, boolean>; }
    catch { return {}; }
  });
  const [imagePrice, setImagePrice] = useState("");
  const [videoPrice, setVideoPrice] = useState("");
  const [run, setRun] = useState<DirectorRunState>(DIRECTOR_IDLE);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    const res = await api.listCanvases({});
    setCanvases(res.canvases);
    setCanvasId((p) => p || res.canvases[0]?.id || "");
  }, []);
  useEffect(() => { void refresh().catch((e: unknown) => setMessage(`读画布列表失败：${e instanceof Error ? e.message : String(e)}`)); }, [refresh]);

  useEffect(() => {
    if (!directorActive(run)) return;
    const t = window.setInterval(() => {
      void pollDirectorAgent(run, "科幻导演台").then(setRun).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(t);
  }, [run]);

  function toggleGate(id: string, v: boolean) {
    const next = { ...gates, [id]: v };
    setGates(next);
    try { localStorage.setItem("scifi-director:gates", JSON.stringify(next)); } catch { /* ignore */ }
  }

  const films = scope === "ALL" ? SCIFI_FILMS : SCIFI_FILMS.filter((f) => f.key === scope);
  const gateText = SCIFI_GATES.map((g) => `${g.label}：${gates[g.id] ? "已确认" : "未确认"}`).join("；");

  async function ensureCanvas(): Promise<string> {
    if (canvasId) return canvasId;
    const created = await api.createCanvas({ title: "科幻导演台·PROJECT HUMANITY" });
    setCanvasId(created.canvas.id);
    await refresh();
    return created.canvas.id;
  }

  async function agentPhase(phase: 1 | 2 | 3) {
    if (directorActive(run) || busy) return;
    if (phase === 2 && !(gates.concept && gates.budget && gates.model)) {
      setMessage("门禁未过：先勾选确认 ①创意方案 ②预算 ④模型路线（Muse 原生），再启动生成阶段。已阻止。");
      return;
    }
    if (phase === 3 && !gates.storyboard) {
      setMessage("门禁未过：正式分镜图片还没确认（③），已阻止逐镜视频生成。先看关键帧再勾选确认。");
      return;
    }
    const target = theme.trim()
      ? `新科幻主题：${theme.trim()}（按12阶段新创一部30秒短片）`
      : `PROJECT HUMANITY ${scope === "ALL" ? "三部曲全部" : `单部 ${scope}`}：\n${films.map(filmBrief).join("\n")}`;
    const instruction =
      phase === 1
        ? "阶段01-04全自动：创意策划→完整分镜→工具核查→预算估算，自动建全部节点连线（基准图/关键帧/视频/合成/审片/预算/交付清单）填完整提示词，只建节点不生成，停在预算门禁汇报等确认。"
        : phase === 2
          ? "阶段06-08全自动：生成基准图（A/B已通过不重做，C进行中不重复生成只等回填）与全部正式分镜关键帧，回填节点，停在分镜图片门禁汇报等确认，不生成视频。"
          : "阶段09-12全自动：逐镜生成视频（关键帧首帧+基准图锁一致性）→音乐声音→合成成片+封面→逐镜审片报告与费用记录，超预算/超时立即停下汇报。";
    setRun({ ...DIRECTOR_IDLE, phase: "sending", text: "正在启动科幻导演 Agent 全自动…" });
    try {
      const id = await ensureCanvas();
      const state = await startDirectorAgent({
        canvasId: id,
        content: `/科幻导演 ${target}\n${instruction}\n门禁状态：${gateText}`,
        skillName: "科幻导演",
        skillTemplate: SCIFI_AGENT_TEMPLATE,
        aspect: "16:9",
        permission: phase === 1 ? "confirm-generate" : "auto",
        label: "科幻导演台",
      });
      setRun(state);
    } catch (e) {
      setRun({ ...DIRECTOR_IDLE, phase: "failed", text: `启动失败：${e instanceof Error ? e.message : String(e)}` });
    }
  }

  async function placeNodes() {
    if (busy || directorActive(run)) return;
    setBusy("落节点中");
    try {
      const id = await ensureCanvas();
      const data = await api.getCanvas({ canvasId: id });
      const before = data.nodes.length;
      const baseX = data.nodes.reduce((m, n) => Math.max(m, n.x), -560) + 560;
      const stamp = Date.now().toString(36);
      const nid = (k: string) => `scifi-${stamp}-${k}`.slice(0, 64);
      type NodeInput = NonNullable<Parameters<typeof api.applyCanvasOps>[0]["nodes"]>[number];
      const nodes: NodeInput[] = [];
      const edges: Array<{ id: string; from: string; to: string }> = [];
      const groups: Array<{ id: string; title: string }> = [];
      films.forEach((f, fi) => {
        const y0 = fi * 3800;
        const g = (label: string) => {
          const gid = nid(`${f.key}-g-${label}`);
          groups.push({ id: gid, title: `科幻导演·${f.key}《${f.title}》${label}` });
          return gid;
        };
        const gRef = g("基准图"), gShot = g("关键帧"), gVid = g("视频"), gDoc = g("审片交付");
        const refIds = f.refs.map((r, i) => {
          const nodeId = nid(r.id);
          nodes.push({ id: nodeId, type: "image", title: `${r.id}（${f.refStatus}）`, content: `${SCIFI_MASTER_IMAGE}\n${f.character}\n${f.environment}\n${r.prompt}\n${SCIFI_NEGATIVE}`, x: baseX, y: y0 + i * 340, aspect: "16:9", duration: 10, groupId: gRef, asset: true, review: "pending", version: "R01", studioRole: "character" });
          return nodeId;
        });
        const composeId = nid(`${f.key}-compose`);
        f.shots.forEach((s, i) => {
          const kfId = nid(`${s.id}-kf`);
          const vidId = nid(`${s.id}-vid`);
          nodes.push({ id: kfId, type: "image", title: `${s.id}关键帧·${s.scene}`, content: `${SCIFI_MASTER_IMAGE}\n${f.character}\n${s.imagePrompt}\n摄影：${s.camera}；时间：${s.time}\n${SCIFI_NEGATIVE}`, x: baseX + 520, y: y0 + i * 340, aspect: "16:9", duration: 10, groupId: gShot, review: "pending", version: "R01", studioRole: "storyboard-frame" });
          nodes.push({ id: vidId, type: "video", title: `${s.id}视频·${s.scene}`, content: `${SCIFI_MASTER_VIDEO}\n${s.videoPrompt}\n摄影：${s.camera}；时长：${s.time}\n${SCIFI_NEGATIVE}`, x: baseX + 1040, y: y0 + i * 340, aspect: "16:9", duration: 10, resolution: "720p", groupId: gVid, review: "pending", version: "R01", studioRole: "shot-video" });
          for (const r of refIds) edges.push({ id: nid(`e-${r}-${s.id}`), from: r, to: kfId });
          edges.push({ id: nid(`e-${s.id}-kv`), from: kfId, to: vidId });
          edges.push({ id: nid(`e-${s.id}-vc`), from: vidId, to: composeId });
        });
        nodes.push({ id: composeId, type: "compose", title: `${f.key}《${f.title}》成片合成`, content: `结尾字幕：${f.ending}\n音乐：${f.music}`, x: baseX + 1560, y: y0, aspect: "16:9", duration: 30, groupId: gVid, review: "pending", version: "R01" });
        nodes.push({ id: nid(`${f.key}-qc`), type: "text", title: `${f.key}审片与交付清单`, content: `${SCIFI_QC}\n交付：\n${SCIFI_DELIVERY.join("\n")}\n门禁：${gateText}`, x: baseX + 1560, y: y0 + 420, aspect: "16:9", duration: 10, groupId: gDoc, review: "pending", version: "R01" });
      });
      for (let i = 0; i < nodes.length; i += 60) {
        await api.applyCanvasOps({ canvasId: id, groups: i === 0 ? groups : [], nodes: nodes.slice(i, i + 60), edges: i === 0 ? edges.slice(0, 240) : [], updates: [] });
      }
      for (let i = 240; i < edges.length; i += 240) {
        await api.applyCanvasOps({ canvasId: id, groups: [], nodes: [], edges: edges.slice(i, i + 240), updates: [] });
      }
      const after = (await api.getCanvas({ canvasId: id })).nodes.length;
      setMessage(`落节点成功：新增 ${nodes.length} 个节点、${edges.length} 条连线，画布节点 ${before} → ${after}。基准图→关键帧→视频→合成已连好，未触发生成。`);
      await refresh();
    } catch (e) {
      setMessage(`落节点失败：${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(""); }
  }

  const ip = parseFloat(imagePrice), vp = parseFloat(videoPrice);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 9991, background: "rgba(3,5,10,.72)", display: "flex", justifyContent: "flex-end" }} onClick={onClose}>
      <div style={{ width: "min(560px,100vw)", height: "100dvh", overflowY: "auto", background: "#0b0f1a", color: "#eef2f8", padding: "18px 16px 40px", boxSizing: "border-box", fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0, fontSize: 19 }}>科幻导演台 · Agent 全自动</h2>
          <button type="button" onClick={onClose} style={btnGhost}>关闭</button>
        </div>
        <p style={{ color: "#9aa7bd", fontSize: 13, lineHeight: 1.6 }}>
          PROJECT HUMANITY 三部曲 / 新科幻主题，Agent 按 12 阶段全自动推进，只在五道门禁停下等你确认。
          GPT Image 2.6 / LibTV MAGI-2 未连接，已批准 Muse 原生生成路线。
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {SCIFI_STAGES.map((s, i) => (
            <span key={s} style={{ padding: "4px 10px", borderRadius: 999, fontSize: 12, background: "#164e63", color: "#fff" }}>{i + 1}. {s}</span>
          ))}
        </div>
        <label style={labelStyle}>目标画布</label>
        <select value={canvasId} onChange={(e) => setCanvasId(e.target.value)} style={inputStyle}>
          <option value="">新建一张画布</option>
          {canvases.map((c) => <option key={c.id} value={c.id}>{c.title}（{c.nodeCount} 节点）</option>)}
        </select>
        <label style={labelStyle}>制作范围</label>
        <select value={scope} onChange={(e) => setScope(e.target.value)} style={inputStyle}>
          <option value="ALL">三部曲全部 A+B+C</option>
          {SCIFI_FILMS.map((f) => <option key={f.key} value={f.key}>{f.key}《{f.title}》{f.english}（{f.refStatus}）</option>)}
        </select>
        <label style={labelStyle}>或新科幻主题（填了就新创一部，不套三部曲）</label>
        <input value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="一句话科幻主题…" style={inputStyle} />
        {films.map((f) => (
          <details key={f.key} style={{ marginTop: 10, background: "#111827", borderRadius: 10, padding: "8px 12px" }}>
            <summary style={{ cursor: "pointer", fontSize: 13 }}>{f.key}《{f.title}》· 4 基准图 · 10 镜 · {f.refStatus}</summary>
            <div style={{ fontSize: 12, lineHeight: 1.7, color: "#c6d0e0", whiteSpace: "pre-wrap" }}>{filmBrief(f)}</div>
          </details>
        ))}
        <label style={labelStyle}>五道确认门禁（勾选=已确认，未勾选对应阶段被阻止）</label>
        {SCIFI_GATES.map((g) => (
          <label key={g.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, padding: "6px 0" }}>
            <input type="checkbox" checked={Boolean(gates[g.id])} onChange={(e) => toggleGate(g.id, e.target.checked)} />
            {g.label}
          </label>
        ))}
        <label style={labelStyle}>预算估算（单价未知留空，只报用量不编数字）</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input value={imagePrice} onChange={(e) => setImagePrice(e.target.value)} placeholder="图片单价" inputMode="decimal" style={inputStyle} />
          <input value={videoPrice} onChange={(e) => setVideoPrice(e.target.value)} placeholder="视频每秒单价" inputMode="decimal" style={inputStyle} />
        </div>
        {SCIFI_BUDGET_TIERS.map((t) => (
          <div key={t.name} style={{ fontSize: 13, color: "#c6d0e0", paddingTop: 6 }}>
            {t.name}：{t.images} 图 + {t.clips} 段视频（{t.seconds} 秒）
            {Number.isFinite(ip) && Number.isFinite(vp) ? ` = ${(t.images * ip + t.seconds * vp).toFixed(2)}` : ""}
          </div>
        ))}
        <p style={{ fontSize: 12, color: "#9aa7bd", lineHeight: 1.7 }}>{SCIFI_QC}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          <button type="button" style={btnPrimary} disabled={directorActive(run) || Boolean(busy)} onClick={() => void agentPhase(1)}>Agent全自动·规划落节点</button>
          <button type="button" style={btnPrimary} disabled={directorActive(run) || Boolean(busy)} onClick={() => void agentPhase(2)}>门禁确认后·生成基准图+关键帧</button>
          <button type="button" style={btnDanger} disabled={directorActive(run) || Boolean(busy)} onClick={() => void agentPhase(3)}>分镜确认后·视频+合成交付</button>
          <button type="button" style={btnGhost} disabled={directorActive(run) || Boolean(busy)} onClick={() => void placeNodes()}>{busy || "本地一键落节点（不生成）"}</button>
        </div>
        {run.text && (
          <div style={{ position: "sticky", bottom: 0, marginTop: 14, background: run.phase === "failed" ? "#3f1d1d" : "#14532d", borderRadius: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.7 }}>
            {run.text}
            {(run.phase === "done" || run.phase === "failed") && (
              <button type="button" style={{ ...btnGhost, marginLeft: 10, minHeight: 36 }} onClick={() => setRun(DIRECTOR_IDLE)}>知道了</button>
            )}
          </div>
        )}
        {message && <p style={{ color: "#a7f3d0", fontSize: 13, lineHeight: 1.7 }}>{message}</p>}
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = { display: "block", marginTop: 14, marginBottom: 6, fontSize: 13, color: "#9aa7bd" };
const inputStyle: React.CSSProperties = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10, border: "1px solid rgba(255,255,255,.16)", background: "#111827", color: "#eef2f8", fontSize: 14 };
const btnPrimary: React.CSSProperties = { minHeight: 44, padding: "10px 18px", borderRadius: 999, border: "none", background: "#0e7490", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer" };
const btnGhost: React.CSSProperties = { minHeight: 44, padding: "10px 16px", borderRadius: 999, border: "1px solid rgba(255,255,255,.25)", background: "transparent", color: "#eef2f8", fontSize: 14, cursor: "pointer" };
const btnDanger: React.CSSProperties = { minHeight: 44, padding: "10px 18px", borderRadius: 999, border: "none", background: "#b91c1c", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer" };
