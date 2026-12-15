CREATE TABLE `issue_description_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`session_id` text,
	`research_doc_id` text,
	`base_description` text NOT NULL,
	`description` text NOT NULL,
	`why` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`reject_reason` text,
	`decided_by` text,
	`decided_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`research_doc_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `issue_description_proposals_issue_idx` ON `issue_description_proposals` (`issue_id`,`state`);--> statement-breakpoint
CREATE TABLE `issue_readiness` (
	`issue_id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`scores` text,
	`total` integer,
	`verdict` text,
	`abstain_reason` text,
	`scored_text_hash` text,
	`scored_at` integer,
	`requested_at` integer,
	`run_id` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `issue_readiness_requested_idx` ON `issue_readiness` (`requested_at`);--> statement-breakpoint
CREATE TABLE `issue_triage_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`field` text NOT NULL,
	`value` text NOT NULL,
	`reason` text NOT NULL,
	`state` text DEFAULT 'pending' NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `issue_triage_suggestions_issue_idx` ON `issue_triage_suggestions` (`issue_id`,`state`);