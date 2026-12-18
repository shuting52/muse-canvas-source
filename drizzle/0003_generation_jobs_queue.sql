CREATE TABLE generation_jobs (
  id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL,
  node_type TEXT NOT NULL,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  params_json TEXT NOT NULL,
  reference_media_json TEXT NOT NULL,
  status TEXT NOT NULL,
  result_media_url TEXT NOT NULL DEFAULT '',
  extra_media_urls_json TEXT NOT NULL DEFAULT '[]',
  result_text TEXT NOT NULL DEFAULT '',
  result_shots_json TEXT NOT NULL DEFAULT '[]',
  error TEXT NOT NULL DEFAULT '',
  task_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX generation_jobs_status_created_idx ON generation_jobs (status, created_at);
