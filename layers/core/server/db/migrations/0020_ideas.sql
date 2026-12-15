CREATE TABLE `idea_captures` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idea_captures_workspace_idx` ON `idea_captures` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `idea_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`idea_id` text NOT NULL,
	`round` integer NOT NULL,
	`session_id` text,
	`kind` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`why` text NOT NULL,
	`changes` text NOT NULL,
	`axes` text NOT NULL,
	`payload` text NOT NULL,
	`applied` text,
	`apply_error` text,
	`reject_reason` text,
	`decided_by` text,
	`decided_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`revised_at` integer,
	FOREIGN KEY (`idea_id`) REFERENCES `ideas`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idea_proposals_idea_idx` ON `idea_proposals` (`idea_id`,`round`,`state`);--> statement-breakpoint
CREATE TABLE `idea_references` (
	`id` text PRIMARY KEY NOT NULL,
	`idea_id` text NOT NULL,
	`url` text NOT NULL,
	`kind` text NOT NULL,
	`title` text,
	`timestamp_seconds` integer,
	`position` integer NOT NULL,
	FOREIGN KEY (`idea_id`) REFERENCES `ideas`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idea_references_idea_idx` ON `idea_references` (`idea_id`,`position`);--> statement-breakpoint
CREATE TABLE `ideas` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`created_by` text,
	`client_key` text NOT NULL,
	`title` text NOT NULL,
	`note` text NOT NULL,
	`state` text DEFAULT 'new' NOT NULL,
	`evaluation_note` text,
	`retry_at` integer,
	`answer` text,
	`research_doc_id` text,
	`archived_reason` text,
	`round` integer DEFAULT 0 NOT NULL,
	`forced_project_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`research_doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`forced_project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ideas_client_key_idx` ON `ideas` (`workspace_id`,`client_key`);--> statement-breakpoint
CREATE INDEX `ideas_workspace_state_idx` ON `ideas` (`workspace_id`,`state`);--> statement-breakpoint
CREATE INDEX `ideas_retry_idx` ON `ideas` (`state`,`retry_at`);--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `target_idea_id` text;--> statement-breakpoint
CREATE INDEX `agent_sessions_idea_idx` ON `agent_sessions` (`target_idea_id`);--> statement-breakpoint
ALTER TABLE `document_revisions` ADD `idea_id` text;