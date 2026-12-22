// v0.11.0 — Android background keep-alive state helper (纯 helper).
//
// The JS side calls `window.MuseAndroid.updateKeepAlive(active, title, text)`
// whenever any of these is working:
//   - direct-mode autopilot is enabled with an unfinished run, or
//   - any canvas node is `generating`, or
//   - any generation job is `running` / `queued`, or
//   - the Agent panel is actively running a build.
// When everything finishes / pauses, the service is stopped cleanly.

export const KEEP_ALIVE_TITLE = "Muse 正在创作";

export type KeepAliveInput = {
  autopilotEnabled?: boolean;
  autopilotLabel?: string;
  autopilotProgress?: string;
  autopilotTotal?: number;
  autopilotDone?: number;
  autopilotRunning?: number;
  generatingNodes?: number;
  runningJobs?: number;
  queuedJobs?: number;
  agentActive?: boolean;
};

export type KeepAliveState = {
  active: boolean;
  title: string;
  text: string;
};

export function computeKeepAliveState(input: KeepAliveInput): KeepAliveState {
  const autoActive =
    Boolean(input.autopilotEnabled) &&
    ((input.autopilotTotal ?? 0) > 0 && (input.autopilotDone ?? 0) < (input.autopilotTotal ?? 0) ||
      (input.autopilotRunning ?? 0) > 0);
  const generating = Math.max(0, input.generatingNodes ?? 0);
  const running = Math.max(0, input.runningJobs ?? 0);
  const queued = Math.max(0, input.queuedJobs ?? 0);
  const agent = Boolean(input.agentActive);
  const active = autoActive || generating > 0 || running > 0 || queued > 0 || agent;
  if (!active) return { active: false, title: "", text: "" };

  const parts: string[] = [];
  if (autoActive) {
    const label = (input.autopilotLabel ?? "").trim();
    const progress = (input.autopilotProgress ?? "").trim();
    if (label || progress) {
      parts.push([label, progress].filter(Boolean).join(" · "));
    } else {
      parts.push("全自动创作中");
    }
  }
  const busy = Math.max(generating, running);
  if (busy > 0) parts.push(`正在生成 ${busy} 项`);
  if (queued > 0) parts.push(`排队 ${queued} 项`);
  if (agent) parts.push("Agent 正在搭建画布");
  const text = parts.join(" · ") || "后台生成中，切到别的应用也会继续";
  return { active: true, title: KEEP_ALIVE_TITLE, text };
}
