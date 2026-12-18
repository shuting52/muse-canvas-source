ALTER TABLE generation_jobs ADD COLUMN agent_run_id TEXT;
--> statement-breakpoint
CREATE TABLE transcription_jobs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  audio_url TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  task_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
