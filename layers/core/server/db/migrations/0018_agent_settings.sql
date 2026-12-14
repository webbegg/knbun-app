CREATE TABLE `agent_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text,
	`workspace_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`end_reason` text,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`turns` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_runs_workspace_idx` ON `agent_runs` (`workspace_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `agent_runs_session_idx` ON `agent_runs` (`session_id`);--> statement-breakpoint
CREATE TABLE `agent_settings` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`auth` text DEFAULT 'subscription' NOT NULL,
	`api_key_ciphertext` text,
	`api_key_hint` text,
	`model` text DEFAULT 'sonnet' NOT NULL,
	`agent_id` text,
	`max_turns` integer DEFAULT 30 NOT NULL,
	`max_budget_usd` real DEFAULT 1 NOT NULL,
	`timeout_minutes` integer DEFAULT 10 NOT NULL,
	`daily_budget_usd` real DEFAULT 5 NOT NULL,
	`max_concurrent` integer DEFAULT 2 NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`agent_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
