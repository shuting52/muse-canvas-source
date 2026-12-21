ALTER TABLE generation_jobs ADD COLUMN spawned_at integer;
--> statement-breakpoint
ALTER TABLE generation_jobs ADD COLUMN claimed_at integer;
--> statement-breakpoint
ALTER TABLE generation_jobs ADD COLUMN finished_at integer;
