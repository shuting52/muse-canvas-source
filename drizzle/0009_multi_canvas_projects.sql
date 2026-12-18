CREATE TABLE canvases (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '未命名画布',
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO canvases (id, title, data, created_at, updated_at)
SELECT
  'legacy-main',
  COALESCE(NULLIF(json_extract(data, '$.title'), ''), '未命名项目'),
  data,
  updated_at,
  updated_at
FROM canvas_state
WHERE id = 1;
--> statement-breakpoint
UPDATE canvases
SET
  title = '重生八零·荒厂轰鸣',
  data = json_set(data, '$.title', '重生八零·荒厂轰鸣')
WHERE id = 'legacy-main'
  AND title = '未命名项目'
  AND data LIKE '%第1集·时间线%';
--> statement-breakpoint
ALTER TABLE generation_jobs ADD COLUMN canvas_id TEXT NOT NULL DEFAULT 'legacy-main';
--> statement-breakpoint
ALTER TABLE agent_sessions ADD COLUMN canvas_id TEXT NOT NULL DEFAULT 'legacy-main';
--> statement-breakpoint
CREATE INDEX canvases_updated_idx ON canvases (updated_at);
--> statement-breakpoint
CREATE INDEX generation_jobs_canvas_created_idx ON generation_jobs (canvas_id, created_at);
--> statement-breakpoint
CREATE INDEX agent_sessions_canvas_updated_idx ON agent_sessions (canvas_id, updated_at);
