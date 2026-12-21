// Drizzle schema for this space.
//
// Each canvas project (nodes, edges, groups, workflow templates +
// generation history) is one JSON document in `canvases`: the client
// edits a canvas as a unit and autosaves it whole, so there is
// nothing inside a document to query relationally. The pre-multi-
// canvas document was migrated into the `legacy-main` project by
// migration 0009; `canvas_state` remains only as that migration's
// untouched source/backup and is no longer read or written. No
// example workflow is seeded (user asked for none, 2026-12-17): a
// newly created canvas starts as a truly empty document, and
// leftover preset example nodes are stripped on load/save in
// actions.ts.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const canvasState = sqliteTable("canvas_state", {
  id: integer("id").primaryKey(),
  data: text("data").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const canvases = sqliteTable("canvases", {
  id: text("id").primaryKey(),
  title: text("title").notNull().default("未命名画布"),
  data: text("data").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// In-canvas generation queue: clicking 生成 on a node creates a job
// here and spawns a background agent task that generates the media
// and writes it back onto the node via completeGeneration. The
// canvas document stays the single source for node layout/content;
// jobs only carry the generation request and its outcome.
export const generationJobs = sqliteTable("generation_jobs", {
  id: text("id").primaryKey(),
  // Owning canvas project: results always backfill this canvas,
  // even if the user has returned home or opened another canvas.
  // Jobs created before multi-canvas belong to `legacy-main`.
  canvasId: text("canvas_id").notNull().default("legacy-main"),
  nodeId: text("node_id").notNull(),
  nodeType: text("node_type", {
    enum: ["text", "image", "video", "audio", "script", "compose", "config", "sequence"],
  }).notNull(),
  title: text("title").notNull(),
  prompt: text("prompt").notNull(),
  paramsJson: text("params_json").notNull(),
  referenceMediaJson: text("reference_media_json").notNull(),
  // "cancelled" = user pressed 停止生成: the job is terminal and a
  // late completeGeneration backfill is ignored, never written.
  // "awaiting-backfill" = generation finished and its result is
  // staged on this row, but applying it to the node has not landed
  // yet （生成与回传解耦）: retrying the backfill never regenerates.
  status: text("status", {
    enum: ["queued", "running", "awaiting-backfill", "done", "failed", "cancelled"],
  }).notNull(),
  // Agent run that enqueued this job in 全自动 mode, so 停止全自动
  // can cancel exactly that run's queued/running generations and
  // leave the user's own manual generations alone. Null = manual.
  agentRunId: text("agent_run_id"),
  resultMediaUrl: text("result_media_url").notNull().default(""),
  // Poster frame image for video results, extracted by the generating
  // agent with ffmpeg so the canvas shows a still image instantly
  // instead of depending on the browser fetching video metadata.
  resultPosterUrl: text("result_poster_url").notNull().default(""),
  // Thumbnail (width-480 JPEG) for image results: the node renders
  // this small file instead of the ~1MB original webp, which a wall
  // of asset nodes could not load reliably on slow networks (black
  // cards). The original stays one click away in the big viewer.
  resultThumbUrl: text("result_thumb_url").notNull().default(""),
  extraMediaUrlsJson: text("extra_media_urls_json").notNull().default("[]"),
  resultText: text("result_text").notNull().default(""),
  resultShotsJson: text("result_shots_json").notNull().default("[]"),
  error: text("error").notNull().default(""),
  taskId: text("task_id"),
  // 五段耗时 stamps (直播复刻）: 入队=createdAt → 派单=spawnedAt →
  // 接单=claimedAt → 生成/回填 → 完成=finishedAt. Null on old rows.
  spawnedAt: integer("spawned_at", { mode: "timestamp_ms" }),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Agent creation panel: a chat session where the user
// describes an idea / picks a /skill, and a background agent task
// plans a workflow, creates nodes + edges on the canvas via
// applyCanvasOps, optionally enqueues generation, and reports back
// in the same conversation. Sessions/messages/runs persist so the
// panel history survives refresh.
export const agentSessions = sqliteTable("agent_sessions", {
  id: text("id").primaryKey(),
  // Owning canvas project: a session's runs only read/write this
  // canvas. Sessions created before multi-canvas belong to
  // `legacy-main`.
  canvasId: text("canvas_id").notNull().default("legacy-main"),
  title: text("title").notNull().default("新会话"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const agentRuns = sqliteTable("agent_runs", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  userMessageId: text("user_message_id").notNull(),
  // "cancelled" = user pressed 停止全自动： terminal, late agent
  // replies / canvas ops / generation enqueues for this run are
  // refused, already-generated media stays.
  status: text("status", {
    enum: ["queued", "running", "done", "failed", "cancelled"],
  }).notNull(),
  // "fullauto" = 全自动： agent runs the whole chain in batches
  // (plan → nodes → generate → compose → cover) without stopping
  // at the per-round caps; "auto" generates the first batch only;
  // "confirm" builds nodes and waits for the user.
  mode: text("mode", { enum: ["fullauto", "auto", "confirm"] })
    .notNull()
    .default("fullauto"),
  progress: text("progress").notNull().default("正在规划…"),
  error: text("error").notNull().default(""),
  // Skill chosen for this run, stored so a queued （插话） run can be
  // spawned later exactly as sent when the previous run finishes.
  skillName: text("skill_name").notNull().default(""),
  skillTemplate: text("skill_template").notNull().default(""),
  taskId: text("task_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// User-created Agent skills (新建技能): name + description + prompt
// template, shown alongside the built-in 官方 skills in the menu.
export const agentSkills = sqliteTable("agent_skills", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  template: text("template").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Voice-input transcription fallback: when the browser has no Web
// Speech API, the client records audio, uploads it to blob storage
// and creates a job here; a background agent transcribes it for
// real (faster-whisper) and writes the text back via
// completeTranscription, and the client polls transcriptionStatus
// and fills the composer.
export const transcriptionJobs = sqliteTable("transcription_jobs", {
  id: text("id").primaryKey(),
  status: text("status", {
    enum: ["queued", "running", "done", "failed"],
  }).notNull(),
  audioUrl: text("audio_url").notNull(),
  mimeType: text("mime_type").notNull().default(""),
  text: text("text").notNull().default(""),
  error: text("error").notNull().default(""),
  taskId: text("task_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const agentMessages = sqliteTable("agent_messages", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  runId: text("run_id"),
  role: text("role", { enum: ["user", "agent", "progress"] }).notNull(),
  content: text("content").notNull().default(""),
  attachmentsJson: text("attachments_json").notNull().default("[]"),
  referencesJson: text("references_json").notNull().default("[]"),
  settingsJson: text("settings_json").notNull().default("{}"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
