CREATE TABLE `coding_sessions` (
	`session_id` text PRIMARY KEY NOT NULL,
	`issue_id` text,
	`project_id` text,
	`checkout_path` text NOT NULL,
	`path` text NOT NULL,
	`branch` text NOT NULL,
	`base_commit` text NOT NULL,
	`config` text NOT NULL,
	`pr_url` text,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coding_sessions_open_issue_idx` ON `coding_sessions` (`issue_id`) WHERE ended_at IS NULL;