ALTER TABLE agent_runs ADD COLUMN skill_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE agent_runs ADD COLUMN skill_template TEXT NOT NULL DEFAULT '';
