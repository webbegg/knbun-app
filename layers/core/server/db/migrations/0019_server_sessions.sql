ALTER TABLE `agent_session_activities` ADD `author_id` text REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `kind` text DEFAULT 'external' NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `sdk_session_id` text;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `sdk_cost_usd` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `model` text;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `running_since` integer;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `cost_usd` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `turns` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `run_ms` integer DEFAULT 0 NOT NULL;